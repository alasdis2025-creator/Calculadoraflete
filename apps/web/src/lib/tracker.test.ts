import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';


const post = vi.fn(); let nowShift = 0, offline = false, ApiError: typeof import('./api.ts').ApiError;
vi.mock('./session.tsx', () => ({ api: { post: (...a: unknown[]) => post(...a), now: () => Date.now() + nowShift }, offlineSession: () => offline }));
const disk = new Map<string, string>();
const wait = () => vi.advanceTimersByTimeAsync(0);
let onPos: ((p: unknown) => void) | null = null, t: typeof import('./tracker.ts');
const pos = (lat: number) => onPos!({ coords: { latitude: lat, longitude: -57.5, accuracy: 8, speed: 10, heading: 0, altitude: 90 }, timestamp: Date.now() });
const late = () => [...disk].filter(([k]) => k.startsWith('alas-fleet-pendiente')).map(([, v]) => JSON.parse(v));
const T1 = { id: 'v1', truckId: 'k1' }, T2 = { id: 'v2', truckId: 'k1' }, net = () => new ApiError(0, 'SIN_RED', 'x');

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') }); vi.resetModules(); disk.clear(); post.mockReset(); onPos = null; nowShift = 0; offline = false;
  const ls = { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { disk.set(k, v); }, removeItem: (k: string) => { disk.delete(k); }, key: (i: number) => [...disk.keys()][i] ?? null, get length() { return disk.size; } };
  vi.stubGlobal('localStorage', ls); vi.stubGlobal('navigator', { geolocation: { watchPosition: (f: (p: unknown) => void) => { onPos = f; return 1; }, clearWatch: () => { onPos = null; } } });
  vi.stubGlobal('document', { hidden: false, addEventListener: () => undefined, removeEventListener: () => undefined }); vi.stubGlobal('addEventListener', () => undefined); vi.stubGlobal('removeEventListener', () => undefined);
  ({ ApiError } = await import('./api.ts')); t = await import('./tracker.ts');
});
afterEach(() => { t.tracker.pause(); vi.unstubAllGlobals(); vi.useRealTimers(); });
let step = 0;
const ride = async (n: number) => { for (let i = 0; i < n; i++) { await vi.advanceTimersByTimeAsync(12_000); pos(-25.3 + step++ * 0.002); } };

describe('nada de lo grabado se pierde', () => {
  it('un rechazo definitivo guarda aparte lo que faltaba mandar', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null); await ride(4);
    post.mockRejectedValue(new ApiError(404, 'NO_EXISTE', 'No está')); await vi.advanceTimersByTimeAsync(36_000);
    expect(late()).toHaveLength(1); expect(late()[0].queue).toHaveLength(4);
    // Más tarde el servidor lo acepta: sale todo y no queda nada.
    post.mockResolvedValue({ ok: true, status: 'EN_CURSO', following: true, rejected: [] }); await vi.advanceTimersByTimeAsync(3600_000); expect(late()).toHaveLength(0);
    expect(post.mock.calls.at(-1)![1].points).toHaveLength(4);
  });
  it('los puntos que el servidor no guardó quedan como constancia y no se repiten', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null); await ride(3);
    post.mockImplementation(async (_u: string, b: { points: { id: string }[] }) => ({ ok: true, following: true, rejected: b.points.slice(0, 1).map((p) => p.id) })); await vi.advanceTimersByTimeAsync(36_000);
    expect(late()[0].bad).toHaveLength(1); expect(late()[0].queue).toHaveLength(0); const n = post.mock.calls.length; await t.sendLate(); expect(post.mock.calls.length).toBe(n);
  });
  it('empezar otro viaje sin señal no pisa el anterior', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null); await ride(3); t.tracker.finish(null); await wait(); t.tracker.begin(T2, 0, null); await wait();
    expect(late()[0]).toMatchObject({ tripId: 'v1' }); expect(late()[0].queue).toHaveLength(3); expect(late()[0].finish).not.toBeNull();
    const seen: string[] = []; post.mockImplementation(async (u: string) => { seen.push(u); return { ok: true, following: true, rejected: [] }; }); await t.sendLate();
    expect(seen).toEqual(['/trips/v1/points', '/trips/v1/finish']); expect(late()).toHaveLength(0);
  });
  it('si vence la sesión el GPS sigue anotando, y al volver a entrar sale todo', async () => {
    post.mockResolvedValue({ ok: true, following: true, rejected: [] }); t.tracker.resume('u'); t.tracker.begin(T1, 0, null); await ride(1);
    post.mockRejectedValue(new ApiError(401, 'SESION', 'Venció')); await ride(1); t.tracker.pause(true); await ride(3); expect(onPos).not.toBeNull();
    const calls = post.mock.calls.length; await vi.advanceTimersByTimeAsync(20_000); expect(post.mock.calls.length - calls).toBeLessThan(2);
    const sent: unknown[] = []; post.mockImplementation(async (_u: string, b: { points: unknown[] }) => { sent.push(...b.points); return { ok: true, following: true, rejected: [] }; }); t.tracker.resume('u'); await wait(); expect(sent).toHaveLength(4);
  });
  it('salir a propósito sí apaga el GPS, y entrar con otra cuenta no toca lo ajeno', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null); await ride(2); t.tracker.pause(true); t.tracker.resume('otro'); expect(onPos).toBeNull();
    expect(JSON.parse(disk.get('alas-fleet-viaje:u')!).queue).toHaveLength(2); t.tracker.pause(); t.tracker.resume('u'); await wait(); expect(onPos).not.toBeNull();
  });
});

describe('sin servidor de punta a punta', () => {
  const info = (truckName: string) => ({ startedAt: new Date().toISOString(), driverId: 'd', driverName: 'Ana', truckName, destinationName: null, destinationLat: null, destinationLon: null });
  const out = (id: string) => ({ info: info(`Camión ${id}`), start: { id, startedAt: new Date().toISOString(), truckId: 'k1' } });
  const look = async () => t.tracker.now();
  const path = () => post.mock.calls.map((c) => c[0] as string);
  const up = () => post.mockImplementation(async (u: string) => (u.endsWith('/points') ? { ok: true, status: 'EN_CURSO', following: true, rejected: [] } : { id: 'x' }));

  it('sale, anda y termina sin servidor; al volver llega en orden y una sola vez', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null, out('v1')); await ride(5);
    expect(late()).toHaveLength(0); t.tracker.finish(null); await wait();
    // Terminó: el teléfono queda libre enseguida, sin esperar a nadie.
    expect(onPos).toBeNull(); expect(late()[0].start.id).toBe('v1');
    t.tracker.begin(T2, 0, null, out('v2')); await ride(3); t.tracker.finish(null); await wait(); expect(late()).toHaveLength(2);
    post.mockReset(); up(); t.tracker.wake(); await wait(); await wait();
    expect(path()).toEqual(['/trips/start', '/trips/v1/points', '/trips/v1/finish', '/trips/start', '/trips/v2/points', '/trips/v2/finish']);
    expect(post.mock.calls[0]![1]).toMatchObject({ id: 'v1' }); expect(late()).toHaveLength(0);
    post.mockClear(); await vi.advanceTimersByTimeAsync(120_000); expect(post).not.toHaveBeenCalled();
  });
  it('sale solo, sin tocar nada, cuando el servidor vuelve', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null, out('v1')); await ride(2); t.tracker.finish(null); await wait();
    await vi.advanceTimersByTimeAsync(600_000); const tries = post.mock.calls.length; expect(tries).toBeLessThan(60); expect(late()).toHaveLength(1);
    up(); await vi.advanceTimersByTimeAsync(36_000); expect(late()).toHaveLength(0);
  });
  it('vuelve en pleno viaje: primero la salida y después el recorrido, y sigue', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null, out('v1')); await ride(4); post.mockReset(); up(); t.tracker.wake(); await wait();
    expect(path()).toEqual(['/trips/start', '/trips/v1/points']); expect(onPos).not.toBeNull(); expect((await look()).trip!.m).toBeGreaterThan(500);
  });
  it('recargar la página sin servidor retoma el mismo viaje', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null, out('v1')); await ride(3); t.tracker.pause(); t.tracker.resume('u'); await wait();
    expect((await look()).trip).toMatchObject({ id: 'v1', info: { truckName: 'Camión v1' } }); await ride(1); up(); post.mockClear(); t.tracker.wake(); await wait(); expect(post.mock.calls[1]![1].points).toHaveLength(4);
  });
  it('uno que no se acepta queda marcado y no frena a los demás; uno borrado por la oficina se olvida', async () => {
    post.mockRejectedValue(net()); t.tracker.resume('u');
    for (const id of ['v1', 'v2', 'v3']) { t.tracker.begin({ id, truckId: 'k1' }, 0, null, out(id)); await ride(2); t.tracker.finish(null); await wait(); }
    post.mockImplementation(async (u: string, b: { id?: string }) => { if (b.id === 'v1') throw new ApiError(404, 'NO_EXISTE', 'No se encontró el camión.'); if (b.id === 'v2') throw new ApiError(409, 'VIAJE_BORRADO', 'x'); return u.endsWith('/points') ? { ok: true, following: true, rejected: [] } : {}; });
    t.tracker.wake(); await wait(); await wait(); expect(late().map((l) => l.tripId)).toEqual(['v1']); expect((await look()).late).toMatchObject({ trips: 1, stuck: 1, why: 'No se encontró el camión.' });
    // Más tarde se corrigió: sale solo.
    up(); await vi.advanceTimersByTimeAsync(3700_000); expect(late()).toHaveLength(0);
  });
  it('sin lugar en el equipo, lo guardado para mirar cede el suyo al recorrido', async () => {
    disk.set('alas-fleet-ultimo', 'x'.repeat(500)); const ls = localStorage as unknown as { setItem: (k: string, v: string) => void }, was = ls.setItem;
    ls.setItem = (k, v) => { if (disk.has('alas-fleet-ultimo')) throw new Error('QuotaExceededError'); was(k, v); };
    post.mockRejectedValue(net()); t.tracker.resume('u'); t.tracker.begin(T1, 0, null, out('v1')); await ride(1); expect(JSON.parse(disk.get('alas-fleet-viaje:u')!).queue).toHaveLength(1);
  });
});
it('quien entró sin servidor anota y termina sin enviar; confirmado, sale todo', async () => {
  offline = true; t.tracker.resume('u'); t.tracker.begin(T1, 0, null, { info: { startedAt: 'x', driverId: 'd', driverName: null, truckName: 'K', destinationName: null, destinationLat: null, destinationLon: null }, start: { id: 'v1', startedAt: new Date().toISOString() } });
  await ride(3); t.tracker.finish(null); await wait(); expect(post).not.toHaveBeenCalled(); expect(late()[0].queue).toHaveLength(3); expect(t.tracker.now().stored).not.toBeNull();
  offline = false; post.mockResolvedValue({ ok: true, following: true, rejected: [] }); t.tracker.wake(); await wait(); await wait(); expect(late()).toHaveLength(0);
});
