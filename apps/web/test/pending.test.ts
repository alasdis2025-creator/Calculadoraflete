import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { method: string; path: string; key: string | null; body: unknown }[] = [];
let net: 'ANDA' | 'CORTADO' | 'TUNEL' | 'SE_PIERDE' = 'ANDA', trucks: object[] = [];
const disk = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { disk.set(k, v); }, removeItem: (k: string) => { disk.delete(k); } });
vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
  if (net === 'CORTADO') throw new TypeError('red');
  if (net === 'TUNEL') return new Response('<html>', { status: 530 });
  if (o.method === 'GET') return Response.json({ items: trucks, nextCursor: null });
  calls.push({ method: o.method!, path: String(url), key: new Headers(o.headers).get('idempotency-key'), body: JSON.parse(String(o.body)) });
  trucks = trucks.map((t) => (String(url).endsWith((t as { id: string }).id) ? { ...t, ...JSON.parse(String(o.body)) as object } : t));
  if (net === 'SE_PIERDE') throw new TypeError('se cortó después de recibirlo');
  return Response.json({ ok: true });
});
const { clashes, keep, pending, retryPending } = await import('../src/lib/pending.ts');
const settle = () => new Promise((r) => setTimeout(r, 5));
const edit = { method: 'patch' as const, path: '/trucks/k1', body: { brand: 'Volvo' }, label: 'Editar ABC123', was: { list: '/trucks', id: 'k1', values: { brand: 'Scania' } } };

beforeEach(() => { pending.open(null); disk.clear(); calls.length = 0; net = 'ANDA'; trucks = [{ id: 'k1', brand: 'Scania' }]; pending.open('u1'); });
describe('cambios sin conexión', () => {
  it('con conexión sale en el momento y no queda nada guardado', async () => {
    expect(await keep(edit)).toBe('ENVIADO'); expect(calls).toHaveLength(1); expect(calls[0]!.key).toMatch(/^[0-9a-f-]{36}$/); expect(pending.items()).toEqual([]);
  });
  it('sin red, o con el túnel caído, queda en el equipo y sale al volver', async () => {
    for (const how of ['CORTADO', 'TUNEL'] as const) {
      calls.length = 0; net = how;
      expect(await keep(edit)).toBe('EN_ESPERA');
      // Se cerró y se volvió a abrir.
      pending.open(null); expect(pending.items()).toEqual([]); pending.open('u1'); await settle(); expect(pending.items()).toHaveLength(1);
      net = 'ANDA'; await pending.flush(); expect(pending.items()).toEqual([]); expect(calls).toHaveLength(1);
    }
  });
  it('si se cortó después de llegar, repite con la misma clave', async () => {
    net = 'SE_PIERDE'; expect(await keep({ ...edit, was: undefined as never })).toBe('EN_ESPERA'); await settle();
    net = 'ANDA'; await pending.flush(); expect(new Set(calls.map((c) => c.key)).size).toBe(1); expect(calls.length).toBeGreaterThan(1);
  });
  it('no pisa lo que otra persona cambió, salvo que se pida', async () => {
    net = 'CORTADO'; await keep(edit); await settle(); net = 'ANDA'; trucks = [{ id: 'k1', brand: 'Iveco' }]; await pending.flush();
    expect(calls).toEqual([]); expect(pending.items()[0]).toMatchObject({ error: 'Otra persona cambió estos datos.' });
    retryPending(pending.items()[0]!); await settle(); expect(calls).toHaveLength(1); expect(pending.items()).toEqual([]);
  });
  it('editar dos veces lo mismo sin conexión no choca consigo mismo', async () => {
    net = 'CORTADO'; await keep(edit); await keep({ ...edit, body: { brand: 'MAN' } }); await settle(); net = 'ANDA';
    await pending.flush(); expect(pending.items()).toEqual([]); expect(calls.map((c) => (c.body as { brand: string }).brand)).toEqual(['Volvo', 'MAN']);
  });
  it('ya quedó como se pidió: no es un choque', () => { expect(clashes(edit, { brand: 'Volvo' })).toBe(false); expect(clashes(edit, { brand: 'Scania' })).toBe(false); expect(clashes(edit, { brand: 'Iveco' })).toBe(true); expect(clashes({ ...edit, was: { ...edit.was, values: { brand: null } } }, { brand: undefined })).toBe(false); });
  it('sale en orden, y otra pestaña ve lo mismo', async () => {
    net = 'CORTADO'; await keep({ ...edit, label: 'uno', was: undefined as never }); await settle(); net = 'ANDA';
    expect(await keep({ ...edit, path: '/trucks/k2', label: 'dos', was: undefined as never })).toBe('EN_ESPERA'); await settle();
    expect(calls.map((c) => c.path.slice(-2))).toEqual(['k1', 'k2']);
    disk.set('alas-fleet-cambios:u1', JSON.stringify([{ ...edit, id: 'x', at: '' }])); pending.sync('alas-fleet-cambios:u1'); expect(pending.items()).toHaveLength(1);
  });
});
