import { beforeEach, describe, expect, it, vi } from 'vitest';

// Un teléfono de mentira: disco, GPS, red y cerrojos entre pestañas.
const disk = new Map<string, string>(), calls: { path: string; body: any }[] = [];
let reply: (path: string, body: any) => { status?: number; body: unknown }, gps: ((p: unknown) => void) | null = null;
const held: { reject: (e: unknown) => void }[] = [], queue: (() => void)[] = [];
let busy = false;
const locks = { request: (_: string, o: { steal?: boolean }, go: () => unknown) => new Promise((ok, reject) => {
  const enter = () => { busy = true; const me = { reject }; held.push(me); void Promise.resolve(go()).then((v) => { if (!held.includes(me)) return; held.splice(held.indexOf(me), 1); busy = false; ok(v); queue.shift()?.(); }); };
  if (o.steal) { held.splice(0).forEach((h) => h.reject(new Error('AbortError'))); setTimeout(enter); } else if (busy) queue.push(enter); else setTimeout(enter);
}) };
vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { disk.set(k, v); }, removeItem: (k: string) => { disk.delete(k); }, key: (i: number) => [...disk.keys()][i] ?? null, get length() { return disk.size; } });
vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} });
vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('removeEventListener', () => {});
vi.stubGlobal('navigator', { locks, geolocation: { watchPosition: (f: (p: unknown) => void) => { gps = f; return 1; }, clearWatch: () => { gps = null; } } });
vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
  const path = String(url).replace(/^.*\/v1/, ''), body = JSON.parse(String(o.body)); calls.push({ path, body });
  const r = reply(path, body); return Response.json(r.body, { status: r.status ?? 200 });
});
const tab = async () => { vi.resetModules(); const m = await import('../src/lib/tracker.ts'); return m.tracker as typeof m.tracker & { state?: never }; };
const settle = () => new Promise((r) => setTimeout(r, 15));
let at = Date.now(); const move = (n = 1) => { at += 10_000 * n; gps?.({ coords: { latitude: -25.3 + (at % 1e7) / 1e6, longitude: -57.6, accuracy: 5, speed: 15, heading: 0, altitude: 90 }, timestamp: at }); };
const kept = (u: string) => JSON.parse(disk.get(`alas-fleet-viaje:${u}`) ?? 'null');
const trip = { id: 't1', truckId: 'k1', odometerStartKm: '1000.0' };
const down = () => ({ status: 503, body: {} }), fine = () => ({ body: { ok: true, status: 'EN_CURSO', following: true } });

beforeEach(() => { disk.clear(); calls.length = 0; reply = fine; held.length = 0; queue.length = 0; busy = false; gps = null; });
describe('seguir el viaje desde el navegador', () => {
  it('al salir de la sesión lo pendiente queda para esa persona, no para la siguiente', async () => {
    const t = await tab(); t.resume('u1'); reply = down; t.begin(trip, 0, null); await settle(); move(); await settle();
    expect(kept('u1').queue).toHaveLength(1); t.pause(); expect(gps).toBeNull();
    t.resume('u2'); await settle(); expect(gps).toBeNull(); expect(kept('u1').queue).toHaveLength(1); t.pause();
    reply = fine; t.resume('u1'); await settle(); expect(gps).not.toBeNull(); expect(kept('u1').queue).toHaveLength(0); expect(calls.at(-1)!.body.points).toHaveLength(1);
  });
  it('lo guardado por la versión anterior no se pierde', async () => {
    disk.set('alas-fleet-viaje', JSON.stringify({ tripId: 't1', truckId: 'k1', seq: 7, queue: [{ id: 'p7', seq: 7 }], finish: null }));
    const t = await tab(); t.resume('u1'); await settle(); expect(disk.has('alas-fleet-viaje')).toBe(false); expect(calls[0]!.body.points[0].id).toBe('p7');
  });
  it('la oficina cerró el viaje: entrega lo que tiene y suelta', async () => {
    const t = await tab(); t.resume('u1'); reply = down; t.begin(trip, 0, null); await settle(); move(); await settle(); calls.length = 0;
    reply = () => ({ body: { ok: true, status: 'EN_REVISION', following: false } }); move(); t.wake(); await settle();
    expect(calls.at(-1)!.body.points).toHaveLength(2); expect(kept('u1')).toBeNull(); expect(gps).toBeNull();
  });
  it('si ya había tocado finalizar, el cierre llega aunque la oficina cerrara antes', async () => {
    const t = await tab(); t.resume('u1'); reply = down; t.begin(trip, 0, null); await settle(); move(); t.finish(1200); await settle();
    reply = (p) => ({ body: p.endsWith('finish') ? { id: 't1' } : { ok: true, status: 'EN_REVISION', following: false } });
    t.pause(); t.resume('u1'); await settle(); expect(calls.at(-1)!.path).toBe('/trips/t1/finish'); expect(calls.at(-1)!.body.odometerEndKm).toBe(1200); expect(kept('u1')).toBeNull();
  });
  it('un odómetro rechazado no corta el viaje', async () => {
    const t = await tab(); t.resume('u1'); t.begin(trip, 0, null); await settle(); expect(t.startKm()).toBe(1000);
    reply = (p) => (p.endsWith('finish') ? { status: 409, body: { error: { code: 'ODOMETRO', message: 'Menor al de salida' } } } : fine()); t.finish(5); await settle();
    expect(kept('u1')).toMatchObject({ tripId: 't1', finish: null }); expect(gps).not.toBeNull();
  });
  it('con dos pestañas sigue una sola, y la otra retoma al cerrarse', async () => {
    const a = await tab(); a.resume('u1'); a.begin(trip, 0, null); await settle(); move(); await settle(); const first = gps;
    const b = await tab(); b.resume('u1'); await settle(); expect(gps).toBe(first); expect(b.startKm()).toBeNull();
    a.pause(); await settle(); expect(b.startKm()).toBe(1000); expect(gps).not.toBeNull(); move(); await settle();
    expect(calls.flatMap((c) => c.body.points ?? []).map((p: any) => p.seq)).toEqual([1, 2]);
  });
  it('empezar otro viaje manda lo que quedaba del anterior', async () => {
    const t = await tab(); t.resume('u1'); reply = down; t.begin(trip, 0, null); await settle(); move(); await settle(); calls.length = 0; reply = fine;
    t.begin({ ...trip, id: 't2' }, 0, null); await settle(); expect(calls.find((c) => c.path === '/trips/t1/points')!.body.points).toHaveLength(1); expect(kept('u1').tripId).toBe('t2');
  });
});
