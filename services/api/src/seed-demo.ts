// Entorno DEMO, en una base propia (.data/demo). No toca la base real y se niega a correr contra un servidor.
//   node src/seed-demo.ts          crea los datos y deja la API en http://127.0.0.1:4100 con tres camiones moviéndose
// Los recorridos son inventados sobre ciudades reales: no representan viajes ni proveedores de ALAS.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import type { GpsPoint } from '@alas/core/types';
import { buildApp } from './app.ts';
import { hashPassword } from './auth.ts';
import { migrate, openPglite } from './db.ts';

if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') { console.error('La demo no se carga en una base real.'); process.exit(1); }
export const DEMO_PASSWORD = 'demo-alas-2026';
/** Corta para probar rápido. Solo existe en la demo, que no sale de esta PC. */
const ADMIN_PASSWORD = '1234';
await rm('.data/demo', { recursive: true, force: true }); await mkdir('.data', { recursive: true });
const db = await openPglite('.data/demo'); await migrate(db);
let clock: number | null = null;
const t00 = performance.now(), mark = (s: string) => console.log(`${((performance.now() - t00) / 1000).toFixed(1)}s ${s}`);
const { app, push, processDirty, evaluateAlerts } = await buildApp({ db, now: () => new Date(clock ?? Date.now()), loginLimit: 1000 });
const hash = await hashPassword(DEMO_PASSWORD), tok: Record<string, string> = {}, uid: Record<string, string> = {};
const user = async (u: string, name: string, role: string) => { uid[u] = (await db.query('insert into users(username, full_name, role, password_hash) values ($1,$2,$3,$4) returning id', [u, name, role, hash]))[0]!.id; };
const call = async (as: string, method: any, url: string, payload?: any) => {
  tok[as] ??= (await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { username: as, password: DEMO_PASSWORD } })).json().token;
  const r = await app.inject({ method, url: '/v1' + url, payload, headers: { authorization: `Bearer ${tok[as]}` } });
  if (r.statusCode >= 300) throw new Error(`${method} ${url}: ${r.body}`);
  return r.json();
};
await user('admin', 'Administración DEMO', 'ADMIN'); await user('gerencia', 'Gerencia DEMO', 'ADMIN'); await user('operador', 'Operaciones DEMO', 'OPERADOR'); await user('finanzas', 'Finanzas DEMO', 'FINANZAS');

const C: Record<string, [number, number]> = { asu: [-25.2867, -57.647], slo: [-25.3397, -57.5088], ita: [-25.3925, -57.3542], ypa: [-25.407, -57.289], caa: [-25.3857, -57.1422], eus: [-25.3753, -56.96], ovi: [-25.444, -56.44], cgz: [-25.47, -56.017], cam: [-25.37, -55.7], cde: [-25.5097, -54.6111], itaa: [-25.5, -57.3667], par: [-25.62, -57.147], car: [-25.7667, -57.2333], sjb: [-26.67, -57.146], enc: [-27.3306, -55.8667] };
type Dest = 'cde' | 'ovi' | 'enc';
clock = Date.now() - 12 * 86_400_000;
const place = (name: string, kind: string, c: string, radiusM = 400) => call('admin', 'POST', '/places', { name, kind, lat: C[c]![0], lon: C[c]![1], radiusM });
const P: Record<string, any> = { slo: await place('Depósito San Lorenzo DEMO', 'DEPOSITO', 'slo'), cde: await place('Sucursal Ciudad del Este DEMO', 'SUCURSAL', 'cde'), enc: await place('Cliente Encarnación DEMO', 'CLIENTE', 'enc'), ovi: await place('Descarga Coronel Oviedo DEMO', 'DESCARGA', 'ovi') };
await call('admin', 'POST', '/places', { name: 'ALAS S.A.', kind: 'CENTRAL', lat: -25.28328, lon: -57.52729, radiusM: 150, address: 'Luque, Central' });
const units: any[] = [];
for (const [i, [name, n]] of ([['Transportes Norte DEMO', 3], ['Fletes del Sur DEMO', 2], ['Logística Este DEMO', 2]] as [string, number][]).entries()) {
  const p = await call('admin', 'POST', '/providers', { legalName: name, ruc: `8009990${i}-${i}`, paymentTerms: '30 días' });
  for (let k = 0; k < n; k++) {
    const no = units.length + 1, u = `conductor${no}`; await user(u, `Conductor DEMO ${no}`, 'CONDUCTOR');
    const d = await call('admin', 'POST', '/drivers', { fullName: `Conductor DEMO ${no}`, providerId: p.id, userId: uid[u] });
    const t = await call('admin', 'POST', '/trucks', { plate: `DEM${String(no).padStart(3, '0')}`, brand: ['Hyundai', 'Isuzu', 'Volvo'][i], providerId: p.id, vehicleType: ['CAMION_MEDIANO', 'CAMION_LIVIANO', 'CAMION_PESADO'][i], ...(no % 3 === 0 ? { size: 'ABIERTO' } : {}), odometerRefKm: 80_000 + no * 1000 });
    clock += 60_000; await call('admin', 'POST', `/trucks/${t.id}/assign`, { driverId: d.id, providerId: p.id });
    units.push({ user: u, driverId: d.id, truckId: t.id, providerId: p.id, odo: 80_000 + no * 1000 });
  }
}
// Cuenta que comparten los choferes de un proveedor: tiene un camión libre y dos en viaje.
await call('admin', 'POST', '/users', { username: 'proveedor', fullName: 'Transportes Norte DEMO', role: 'PROVEEDOR', providerId: units[0].providerId, password: DEMO_PASSWORD });
await call('admin', 'POST', '/tariffs', { pricePerKm: '4800', currency: 'PYG', validFrom: '2026-01-01', notes: 'Precio inventado para la demo' });
await call('admin', 'POST', '/tariffs', { fixedMinor: '1650000', currency: 'PYG', validFrom: '2026-01-01', providerId: units[3].providerId, notes: 'Precio inventado para la demo' });
await call('admin', 'POST', '/tariffs', { pricePerKm: '5300', currency: 'PYG', validFrom: '2026-01-01', providerId: units[5].providerId, notes: 'Precio inventado para la demo' });

clock = null; for (const k of Object.keys(tok)) delete tok[k];
mark('maestros');
const R = 6_371_008.8, rad = Math.PI / 180;
const dist = (a: number[], b: number[]) => { const x = (b[1]! - a[1]!) * rad * Math.cos(((a[0]! + b[0]!) / 2) * rad), y = (b[0]! - a[0]!) * rad; return Math.hypot(x, y) * R; };
/** Por dónde va la ruta de verdad: calles de OpenStreetMap (ODbL), calculadas una vez y guardadas en `demo-routes.json`. */
const ROADS = JSON.parse(await readFile(new URL('demo-routes.json', import.meta.url), 'utf8')) as Record<Dest, [number, number][]>;
function track(u: any, tripId: string, dest: Dest, t0: number, o: { stopAtKm?: number; stopMin?: number; gapKm?: [number, number]; everyS?: number } = {}): { pts: GpsPoint[]; km: number } {
  const line = ROADS[dest], every = o.everyS ?? 20, pts: GpsPoint[] = []; let t = t0, total = 0, stopped = false, v = 0;
  const push = (lat: number, lon: number, kmh: number, h: number) => pts.push({ id: randomUUID(), tripId, truckId: u.truckId, seq: pts.length + 1, lat: lat + (Math.random() - 0.5) * 4e-5, lon: lon + (Math.random() - 0.5) * 4e-5, deviceTime: new Date(t).toISOString(), accuracyM: 5 + Math.random() * 8, speedMps: kmh / 3.6, headingDeg: h, altitudeM: 150, source: 'APP_ANDROID', batteryPct: 85, online: true, mocked: false });
  let i = 0, along = 0;
  while (i < line.length - 1) {
    const kmh = 58 + 14 * Math.sin(t / 400_000); v = (kmh / 3.6) * every; along += v; total += v; t += every * 1000;
    while (i < line.length - 1 && along > dist(line[i]!, line[i + 1]!)) { along -= dist(line[i]!, line[i + 1]!); i++; }
    if (i >= line.length - 1) break;
    const a = line[i]!, b = line[i + 1]!, f = along / dist(a, b), lat = a[0] + (b[0] - a[0]) * f, lon = a[1] + (b[1] - a[1]) * f, h = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * rad), b[0] - a[0]) / rad + 360) % 360;
    if (!(o.gapKm && total / 1000 > o.gapKm[0] && total / 1000 < o.gapKm[1])) push(lat, lon, kmh, h);
    if (o.stopAtKm && !stopped && total / 1000 > o.stopAtKm) { stopped = true; for (let m = 0; m < (o.stopMin ?? 10); m++) { t += 60_000; push(lat, lon, 0, h); } }
  }
  return { pts, km: total / 1000 };
}
const B = (b: object) => ({ batchId: randomUUID(), deviceId: 'demo', sentAt: new Date(clock ?? Date.now()).toISOString(), pendingAfter: 0, starts: [], points: [], events: [], finishes: [], ...b });
const START = (u: any, id: string, t0: number, dest: string) => ({ id, truckId: u.truckId, driverId: u.driverId, plannedTripId: null, startedAt: new Date(t0).toISOString(), odometerStartKm: Math.round(u.odo), originPlaceId: P.slo.id, destinationPlaceId: P[dest].id, originText: null, destinationText: null, startLat: C.slo![0], startLon: C.slo![1] });
const send = async (u: any, pts: GpsPoint[]) => { for (let i = 0; i < pts.length; i += 500) await call(u.user, 'POST', '/sync', B({ points: pts.slice(i, i + 500) })); };

const jobs: [number, Dest, number, object, number][] = [
  [0, 'cde', 9, { stopAtKm: 120, stopMin: 25 }, 1], [1, 'ovi', 8, {}, 1.01], [2, 'enc', 7, { stopAtKm: 90, stopMin: 55 }, 1.02], [3, 'enc', 6, { gapKm: [100, 175] }, 1],
  [5, 'cde', 5, { stopAtKm: 210, stopMin: 12 }, 1], [6, 'ovi', 4, {}, 1.4], [0, 'ovi', 3, { stopAtKm: 60, stopMin: 8 }, 1], [5, 'ovi', 2, {}, 1.005],
];
const done: string[] = [];
for (const [n, dest, daysAgo, opt, f] of jobs) {
  const u = units[n], id = randomUUID(), t0 = Date.now() - daysAgo * 86_400_000, { pts, km } = track(u, id, dest, t0, opt), end = Date.parse(pts.at(-1)!.deviceTime);
  clock = end + 60_000; for (const k of Object.keys(tok)) delete tok[k];
  await call(u.user, 'POST', '/sync', B({ starts: [START(u, id, t0, dest)] })); await send(u, pts);
  const odoEnd = Math.round(u.odo) + Math.round(km * f);
  await call(u.user, 'POST', '/sync', B({ finishes: [{ tripId: id, finishedAt: new Date(end).toISOString(), odometerEndKm: odoEnd, notes: null, lastSeq: pts.length }] }));
  u.odo = odoEnd; await processDirty(); done.push(id); mark(`viaje ${done.length} de ${jobs.length}, ${pts.length} puntos`);
}
clock = null; for (const k of Object.keys(tok)) delete tok[k];
for (const id of done.slice(0, 5)) { const t = await call('admin', 'GET', `/trips/${id}`); if (t.recognizedM != null) await call('admin', 'POST', `/trips/${id}/approve`); }
const iso = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
const s = await call('finanzas', 'POST', '/settlements', { providerId: units[0].providerId, from: iso(15), to: iso(0), currency: 'PYG' }); await call('admin', 'POST', `/settlements/${s.id}/approve`);
await call('operador', 'POST', '/trips', { truckId: units[3].truckId, driverId: units[3].driverId, scheduledFor: new Date(Date.now() + 86_400_000).toISOString(), originPlaceId: P.slo.id, destinationPlaceId: P.enc.id });

// En curso: dos en marcha, uno detenido y uno que dejó de comunicarse.
const running: { u: any; rest: GpsPoint[] }[] = [];
for (const [n, dest, startedMin, opt, silentMin] of [[1, 'cde', 100, {}, 0], [4, 'enc', 75, {}, 0], [2, 'cde', 110, { stopAtKm: 55, stopMin: 300 }, 0], [6, 'cde', 160, {}, 80]] as [number, Dest, number, object, number][]) {
  const u = units[n], id = randomUUID(), t0 = Date.now() - startedMin * 60_000, { pts } = track(u, id, dest, t0, { everyS: 5, ...opt }), cut = Date.now() - silentMin * 60_000;
  if (silentMin) clock = cut;
  await call(u.user, 'POST', '/sync', B({ starts: [START(u, id, t0, dest)], pendingAfter: 0 })); await send(u, pts.filter((p) => Date.parse(p.deviceTime) <= cut)); clock = null;
  if (!silentMin) running.push({ u, rest: pts.filter((p) => Date.parse(p.deviceTime) > cut) });
}
await processDirty(); await evaluateAlerts();
// Conversación de ejemplo entre la oficina y un proveedor.
const norte = units[0].providerId, [enViaje] = await db.query("select id from trips where truck_id = $1 and status = 'EN_CURSO'", [units[2].truckId]), at = C.ita!;
for (const [who, minAgo, body] of [['proveedor', 95, { body: 'Buen día, salimos con la carga completa', tripId: enViaje!.id }], ['operador', 92, { body: 'Buen día. Entrega en Ciudad del Este antes de las 18' }], ['proveedor', 40, { kind: 'AVERIA', body: 'Pinchó una cubierta, ya la estamos cambiando', tripId: enViaje!.id, lat: at[0], lon: at[1] }]] as [string, number, object][])
{ clock = Date.now() - minAgo * 60_000; await call(who, 'POST', `/chats/${norte}/messages`, { id: randomUUID(), ...body }); }
clock = null;
await db.query('update users set password_hash = $1 where username = $2', [await hashPassword(ADMIN_PASSWORD), 'admin']);
await app.listen({ port: Number(process.env.PORT ?? 4100), host: '127.0.0.1' });
console.log(`DEMO lista en http://127.0.0.1:${process.env.PORT ?? 4100} · usuarios admin, gerencia, operador, finanzas, proveedor · clave ${DEMO_PASSWORD} (admin: ${ADMIN_PASSWORD})`);
let busy = false;
const timer = setInterval(async () => {
  if (busy) return; busy = true;
  try { for (const r of running) { const due = r.rest.filter((p) => Date.parse(p.deviceTime) <= Date.now()); if (due.length) { await call(r.u.user, 'POST', '/sync', B({ points: due })); r.rest = r.rest.slice(due.length); } } await processDirty(); await push.dispatch(); } catch (e) { console.error(e); } finally { busy = false; }
}, 5000);
process.once('SIGINT', async () => { clearInterval(timer); await app.close(); await db.close(); process.exit(0); });
