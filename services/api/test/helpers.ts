import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/auth.ts';
import { buildApp } from '../src/app.ts';
import type { AppOptions } from '../src/app.ts';
import { migrate, openPglite } from '../src/db.ts';
import type { GpsPoint, SyncBatch } from '@alas/core/types';

export const PASS = 'clave-de-prueba-1';
export async function setup(gatewayKey: string | null = null, over: Partial<AppOptions> = {}, /** De fábrica se trabaja solo con GPS; las reglas con odómetro se siguen probando. */ odometer = true) {
  const db = await openPglite(); await migrate(db);
  if (odometer) await db.query(`insert into settings(key, value) values ('validation', '{"useOdometer": true}')`);
  const clock = { t: Date.parse('2026-06-10T12:00:00Z') };
  const built = await buildApp({ db, now: () => new Date(clock.t), gatewayKey, loginLimit: 1000, /* La red de calles de esta PC no puede cambiar el resultado de una prueba. */ roadsFile: 'sin-calles.bin', ...over });
  const hash = await hashPassword(PASS), users: Record<string, string> = {}, tokens: Record<string, string> = {};
  for (const [u, role] of [['admin', 'ADMIN'], ['admin2', 'ADMIN'], ['oper', 'OPERADOR'], ['fin', 'FINANZAS'], ['chofer', 'CONDUCTOR'], ['chofer2', 'CONDUCTOR']])
    users[u!] = (await db.query('insert into users(username, full_name, role, password_hash) values ($1,$1,$2,$3) returning id', [u, role, hash]))[0]!.id;
  const call = async (as: string | null, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await built.app.inject({ method: method as any, url: '/v1' + url, payload: body as any, headers: { ...(as ? { authorization: `Bearer ${tokens[as]}` } : {}), ...headers } });
    return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : null as any, raw: r.rawPayload };
  };
  await Promise.all(Object.keys(users).map(async (u) => { tokens[u] = (await call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token; }));
  /** Las pruebas adelantan el reloj días: renueva las sesiones sin volver a calcular claves. */
  const relogin = () => db.query('update sessions set expires_at = $1', [new Date(clock.t + 10 * 86_400_000)]);
  await relogin();
  const ok = async (as: string, method: string, url: string, body?: unknown) => { const r = await call(as, method, url, body); if (r.status >= 300) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const prov = await ok('admin', 'POST', '/providers', { legalName: 'Transporte Uno SA', ruc: '80000001-1' });
  const prov2 = await ok('admin', 'POST', '/providers', { legalName: 'Transporte Dos SA', ruc: '80000002-2' });
  const mk = async (user: string, p: any, plate: string) => {
    const driver = await ok('admin', 'POST', '/drivers', { fullName: `Conductor ${plate}`, providerId: p.id, userId: users[user] });
    const truck = await ok('admin', 'POST', '/trucks', { plate, providerId: p.id, vehicleType: 'CAMION_MEDIANO', odometerRefKm: 1000 });
    await ok('admin', 'POST', `/trucks/${truck.id}/assign`, { driverId: driver.id, providerId: p.id });
    return { driver, truck };
  };
  const a = await mk('chofer', prov, 'AAA111'), b = await mk('chofer2', prov2, 'BBB222');
  const advance = (s: number) => { clock.t += s * 1000; };
  advance(60);
  return { ...built, db, clock, advance, call, ok, users, prov, prov2, a, b, relogin, close: async () => { await built.app.close(); await db.close(); } };
}
export type Env = Awaited<ReturnType<typeof setup>>;

/** Recorrido recto hacia el este a velocidad constante. Longitud exacta sobre el paralelo, calculada aparte del motor. */
export function drive(o: { tripId: string; truckId: string; startMs: number; km: number; kmh?: number; everyS?: number; seq0?: number; lon0?: number; over?: Partial<GpsPoint> }): GpsPoint[] {
  const kmh = o.kmh ?? 60, every = o.everyS ?? 10, lat = -25.3, mPerDeg = (Math.PI / 180) * 6_371_008.8 * Math.cos((lat * Math.PI) / 180);
  const n = Math.round((o.km / kmh) * 3600 / every), step = (o.km * 1000) / n;
  return Array.from({ length: n + 1 }, (_, i) => ({ id: randomUUID(), tripId: o.tripId, truckId: o.truckId, seq: (o.seq0 ?? 1) + i, lat, lon: (o.lon0 ?? -57.5) + (i * step) / mPerDeg, deviceTime: new Date(o.startMs + i * every * 1000).toISOString(),
    accuracyM: 6, speedMps: kmh / 3.6, headingDeg: 90, altitudeM: 120, source: 'APP_ANDROID' as const, batteryPct: 80, online: true, mocked: false, ...o.over }));
}
export const batch = (b: Partial<SyncBatch>): SyncBatch => ({ batchId: randomUUID(), deviceId: 'tel-1', sentAt: '2026-06-10T12:00:00Z', pendingAfter: 0, starts: [], points: [], events: [], finishes: [], ...b });
export const start = (x: { driver: any; truck: any }, startMs: number, odo = 1000, id = randomUUID()) => ({ id, truckId: x.truck.id, driverId: x.driver.id, plannedTripId: null, startedAt: new Date(startMs).toISOString(), odometerStartKm: odo, originPlaceId: null, destinationPlaceId: null, originText: 'Asunción', destinationText: 'Caacupé', startLat: -25.3, startLon: -57.5 });

/** Viaje completo ya sincronizado y procesado. */
export async function fullTrip(e: Env, o: { km?: number; odoKm?: number; who?: 'a' | 'b'; odo0?: number } = {}) {
  const who = e[o.who ?? 'a'], user = o.who === 'b' ? 'chofer2' : 'chofer', km = o.km ?? 20, odo0 = o.odo0 ?? Number((await e.db.query('select coalesce(max(odometer_end_km), 1000)::text as v from trips where truck_id = $1', [who.truck.id]))[0]!.v), s = start(who, e.clock.t, odo0);
  const pts = drive({ tripId: s.id, truckId: who.truck.id, startMs: e.clock.t, km });
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await e.ok(user, 'POST', '/sync', batch({ starts: [s] }));
  for (let i = 0; i < pts.length; i += 500) await e.ok(user, 'POST', '/sync', batch({ points: pts.slice(i, i + 500) }));
  await e.ok(user, 'POST', '/sync', batch({ finishes: [{ tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: odo0 + (o.odoKm ?? km), notes: null, lastSeq: pts.length }] }));
  await e.processDirty(); e.advance(60);
  return { id: s.id, pts, trip: await e.ok('admin', 'GET', `/trips/${s.id}`) };
}
