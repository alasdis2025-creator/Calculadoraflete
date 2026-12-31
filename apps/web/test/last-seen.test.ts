import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { remember, restore, worthSeeing } from '../src/lib/last-seen.ts';
import { withOwn } from '../src/lib/live.ts';
import type { LiveTruck, Me } from '../src/lib/types.ts';

const box = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const ana = { id: 'ana', role: 'PROVEEDOR' } as Me, NOW = Date.parse('2026-12-31T12:00:00Z');
const full = () => { const c = new QueryClient(); c.setQueryData(['live'], [{ truckId: 'k1' }]); c.setQueryData(['catalog', 'trucks'], [{ id: 'k1' }]); c.setQueryData(['catalog', 'users'], [{ id: 'u' }]); c.setQueryData(['dashboard'], { estimatedMinor: { PYG: '9' } }); c.setQueryData(['/settlements'], [1]); return c; };
const open = (b: ReturnType<typeof box>, me = ana, v = 'v1', now = NOW) => { const c = new QueryClient(); restore(c, me, b, v, now); return c; };

describe('lo último visto', () => {
  it('vuelve lo del mapa, sin importes, pagos ni usuarios', () => {
    const b = box(); remember(full(), ana, b, 'v1', NOW); const c = open(b);
    expect(c.getQueryData(['live'])).toEqual([{ truckId: 'k1' }]); expect(c.getQueryData(['catalog', 'trucks'])).toHaveLength(1);
    for (const k of [['catalog', 'users'], ['dashboard'], ['/settlements']]) expect(c.getQueryData(k)).toBeUndefined();
    expect(b.m.values().next().value).not.toContain('estimatedMinor');
    for (const k of [['catalog', 'tariffs'], ['catalog', 'assignments', 'x'], ['chat', 'p'], ['settlement', 'x']]) expect(worthSeeing(k)).toBe(false);
  });
  it('no lo ve otra persona, ni sirve con otra versión o pasada una semana', () => {
    const b = box(); remember(full(), ana, b, 'v1', NOW);
    for (const c of [open(b, { ...ana, id: 'beto' }), open(b, ana, 'v2'), open(b, ana, 'v1', NOW + 8 * 86_400_000)]) expect(c.getQueryData(['live'])).toBeUndefined();
    b.m.set('alas-fleet-ultimo', '{roto'); expect(open(b).getQueryData(['live'])).toBeUndefined();
  });
  it('una consulta que falló conserva su dato', async () => {
    const c = full(), b = box(); await c.fetchQuery({ queryKey: ['live'], retry: false, queryFn: () => Promise.reject(new Error('red')) }).catch(() => undefined);
    remember(c, ana, b, 'v1', NOW); expect(open(b).getQueryState(['live'])).toMatchObject({ status: 'success', error: null, data: [{ truckId: 'k1' }] });
  });
});
it('sin servidor, el camión de este teléfono sigue en viaje y donde está ahora', () => {
  const k = { truckId: 'k1', tripId: null, lat: 1, lon: 1, gpsTime: '2026-12-31T10:00:00Z', distanceM: 0, road: [[0, 0]] } as unknown as LiveTruck, other = { ...k, truckId: 'k2' };
  const trip = { id: 't', truckId: 'k1', m: 900, info: { startedAt: '2026-12-31T11:00:00Z', driverId: 'd', driverName: 'Ana', truckName: 'X', destinationName: 'Depósito', destinationLat: null, destinationLon: null } }, fix = { lat: -25, lon: -57, accuracyM: 5, speedMps: 10, headingDeg: 90, altitudeM: null, at: NOW };
  const [a, b] = withOwn([k, other], trip, fix, true); expect(a).toMatchObject({ tripId: 't', driverName: 'Ana', destinationName: 'Depósito', lat: -25, distanceM: 900, road: undefined }); expect(b).toBe(other);
  // Con servidor manda lo que dice el servidor.
  const live = [{ ...k, tripId: 't' }]; expect(withOwn(live, trip, fix, false)).toBe(live); expect(withOwn([k], null, fix, true)[0]).toBe(k);
});
