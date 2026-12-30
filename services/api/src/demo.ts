// Datos de demostración: proveedores, camiones y viajes inventados sobre rutas reales de Paraguay.
// Los usan la demo de esta PC (seed-demo.ts) y el botón de Ajustes → Datos (maintenance.ts).
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { GpsPoint } from '@alas/core/types';
import { buildApp } from './app.ts';
import type { AppOptions } from './app.ts';
import { hashPassword } from './auth.ts';
import type { Me } from './auth.ts';
import type { Ctx } from './context.ts';
import type { Db, Q } from './db.ts';
import { handleSync } from './sync.ts';

export type Dest = 'cde' | 'ovi' | 'enc' | 'con' | 'pjc' | 'pil' | 'fil' | 'sgu' | 'eca' | 'vil' | 'san';
/** De dónde a dónde va cada ruta. */
export const TOWNS: Record<Dest, [from: string, to: string]> = {
  cde: ['San Lorenzo', 'Ciudad del Este'], ovi: ['San Lorenzo', 'Coronel Oviedo'], enc: ['San Lorenzo', 'Encarnación'], con: ['San Lorenzo', 'Concepción'], pjc: ['Concepción', 'Pedro Juan Caballero'], pil: ['San Lorenzo', 'Pilar'],
  fil: ['San Lorenzo', 'Filadelfia'], sgu: ['Ciudad del Este', 'Salto del Guairá'], eca: ['Encarnación', 'Ciudad del Este'], vil: ['San Lorenzo', 'Villarrica'], san: ['San Lorenzo', 'San Estanislao'],
};
/** Viaje de la demo que sigue avanzando. `still`: detenido, comunica sin moverse. */
export interface Moving { tripId: string; truckId: string; driverId: string; userId: string; dest: Dest; still?: boolean; /** Hasta cuándo sigue detenido. */ until?: number; /** Al llegar termina el viaje y sale otro de vuelta. */ once?: boolean; /** -1: va de vuelta. */ dir?: 1 | -1 }
export interface DemoOptions { db: Db; password: string; /** Antepuesto a los usuarios, para no chocar con los reales. */ prefix?: string; log?: (s: string) => void; app?: Partial<AppOptions> }
const R = 6_371_008.8, rad = Math.PI / 180;
const dist = (a: number[], b: number[]) => { const x = (b[1]! - a[1]!) * rad * Math.cos(((a[0]! + b[0]!) / 2) * rad), y = (b[0]! - a[0]!) * rad; return Math.hypot(x, y) * R; };
/** Por dónde va la ruta de verdad: calles de OpenStreetMap (ODbL), calculadas una vez y guardadas en `demo-routes.json`. */
const ROADS = JSON.parse(await readFile(new URL('demo-routes.json', import.meta.url), 'utf8')) as Record<Dest, [number, number][]>;

/** Carga la demo en una base sin datos propios. Pasa por la API, con las mismas reglas que un viaje real. */
export async function seedDemo(o: DemoOptions) {
  const { db, prefix: pre = '' } = o;
  let clock: number | null = null;
  const t00 = performance.now(), mark = (s: string) => o.log?.(`${((performance.now() - t00) / 1000).toFixed(1)}s ${s}`);
  const built = await buildApp({ ...o.app, db, now: () => new Date(clock ?? Date.now()), loginLimit: 1000 }), { app, processDirty, evaluateAlerts } = built;
  const hash = await hashPassword(o.password), tok: Record<string, string> = {}, uid: Record<string, string> = {};
  const user = async (u: string, name: string, role: string) => { uid[u] = (await db.query('insert into users(username, full_name, role, password_hash) values ($1,$2,$3,$4) returning id', [pre + u, name, role, hash]))[0]!.id; };
  const call = async (as: string, method: any, url: string, payload?: any) => {
    tok[as] ??= (await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { username: pre + as, password: o.password } })).json().token;
    const r = await app.inject({ method, url: '/v1' + url, payload, headers: { authorization: `Bearer ${tok[as]}` } });
    if (r.statusCode >= 300) throw new Error(`${method} ${url}: ${r.body}`);
    return r.json();
  };
  await user('admin', 'Administración DEMO', 'ADMIN'); await user('gerencia', 'Gerencia DEMO', 'ADMIN'); await user('operador', 'Operaciones DEMO', 'OPERADOR');

  const C: Record<string, [number, number]> = { asu: [-25.2867, -57.647], slo: [-25.3397, -57.5088], ita: [-25.3925, -57.3542], ypa: [-25.407, -57.289], caa: [-25.3857, -57.1422], eus: [-25.3753, -56.96], ovi: [-25.444, -56.44], cgz: [-25.47, -56.017], cam: [-25.37, -55.7], cde: [-25.5097, -54.6111], itaa: [-25.5, -57.3667], par: [-25.62, -57.147], car: [-25.7667, -57.2333], sjb: [-26.67, -57.146], enc: [-27.3306, -55.8667] };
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
  await call('admin', 'POST', '/users', { username: `${pre}proveedor`, fullName: 'Transportes Norte DEMO', role: 'PROVEEDOR', providerId: units[0].providerId, password: o.password });
  await call('admin', 'POST', '/tariffs', { pricePerKm: '4800', currency: 'PYG', validFrom: '2026-01-01', notes: 'Precio inventado para la demo' });
  await call('admin', 'POST', '/tariffs', { fixedMinor: '1650000', currency: 'PYG', validFrom: '2026-01-01', providerId: units[3].providerId, notes: 'Precio inventado para la demo' });
  await call('admin', 'POST', '/tariffs', { pricePerKm: '5300', currency: 'PYG', validFrom: '2026-01-01', providerId: units[5].providerId, notes: 'Precio inventado para la demo' });

  clock = null; for (const k of Object.keys(tok)) delete tok[k];
  mark('maestros');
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
  const s = await call('gerencia', 'POST', '/settlements', { providerId: units[0].providerId, from: iso(15), to: iso(0), currency: 'PYG' }); await call('admin', 'POST', `/settlements/${s.id}/approve`);
  await call('operador', 'POST', '/trips', { truckId: units[3].truckId, driverId: units[3].driverId, scheduledFor: new Date(Date.now() + 86_400_000).toISOString(), originPlaceId: P.slo.id, destinationPlaceId: P.enc.id });

  // En curso: dos en marcha, uno detenido y uno que dejó de comunicarse.
  const moving: Moving[] = [];
  for (const [n, dest, startedMin, opt, silentMin] of [[1, 'cde', 100, {}, 0], [4, 'enc', 75, {}, 0], [2, 'cde', 110, { stopAtKm: 55, stopMin: 300 }, 0], [6, 'cde', 160, {}, 80]] as [number, Dest, number, object, number][]) {
    const u = units[n], id = randomUUID(), t0 = Date.now() - startedMin * 60_000, { pts } = track(u, id, dest, t0, { everyS: 5, ...opt }), cut = Date.now() - silentMin * 60_000;
    if (silentMin) clock = cut;
    await call(u.user, 'POST', '/sync', B({ starts: [START(u, id, t0, dest)], pendingAfter: 0 })); await send(u, pts.filter((p) => Date.parse(p.deviceTime) <= cut)); clock = null;
    if (!silentMin) moving.push({ tripId: id, truckId: u.truckId, driverId: u.driverId, userId: uid[u.user]!, dest, ...('stopMin' in opt ? { still: true } : {}) });
  }
  await processDirty(); await evaluateAlerts();
  // Conversación de ejemplo entre la oficina y un proveedor.
  const norte = units[0].providerId, [enViaje] = await db.query("select id from trips where truck_id = $1 and status = 'EN_CURSO'", [units[2].truckId]), at = C.ita!;
  for (const [who, minAgo, body] of [['proveedor', 95, { body: 'Buen día, salimos con la carga completa', tripId: enViaje!.id }], ['operador', 92, { body: 'Buen día. Entrega en Ciudad del Este antes de las 18' }], ['proveedor', 40, { kind: 'AVERIA', body: 'Pinchó una cubierta, ya la estamos cambiando', tripId: enViaje!.id, lat: at[0], lon: at[1] }]] as [string, number, object][])
  { clock = Date.now() - minAgo * 60_000; await call(who, 'POST', `/chats/${norte}/messages`, { id: randomUUID(), ...body }); }
  clock = null;
  await db.query(`insert into settings(key, value) values ('demo', $1::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify({ loadedAt: new Date().toISOString(), moving })]);
  return built;
}

// ───────── Camiones en marcha ─────────
const STEP_S = 10, SLOW_STEP_S = 60, MAX_BACK_MS = 3 * 3600_000, WATCHED_MS = 2 * 60_000, KMH = 64;
const LINES = Object.fromEntries(Object.entries(ROADS).map(([k, line]) => { const cum = [0]; for (let i = 1; i < line.length; i++) cum.push(cum[i - 1]! + dist(line[i - 1]!, line[i]!)); return [k, { line, cum }]; })) as Record<Dest, { line: [number, number][]; cum: number[] }>;
export type Progress = Map<string, { s: number; dir: 1 | -1 }>;
/** Metros recorridos sobre la ruta en el punto más cercano a esa posición. */
function locate(d: Dest, at: [number, number]): number {
  const { line, cum } = LINES[d]; let best = Infinity, s = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!, b = line[i + 1]!, k = Math.cos(a[0] * rad), bx = (b[1] - a[1]) * k, by = b[0] - a[0], px = (at[1] - a[1]) * k, py = at[0] - a[0], f = Math.min(1, Math.max(0, (px * bx + py * by) / (bx * bx + by * by || 1))), e = Math.hypot(px - f * bx, py - f * by);
    if (e < best) { best = e; s = cum[i]! + f * (cum[i + 1]! - cum[i]!); }
  }
  return s;
}
export const routeLength = (d: Dest) => LINES[d].cum.at(-1)!;
export const routeEnd = (d: Dest, dir: 1 | -1 = 1) => { const [lat, lon] = LINES[d].line.at(dir > 0 ? -1 : 0)!; return { lat, lon }; };
export function pointAt(d: Dest, s: number, dir: 1 | -1) {
  const { line, cum } = LINES[d]; let i = 0; while (i < line.length - 2 && cum[i + 1]! <= s) i++;
  const a = line[i]!, b = line[i + 1]!, f = (s - cum[i]!) / (cum[i + 1]! - cum[i]! || 1), h = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * rad), b[0] - a[0]) / rad;
  return { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, heading: (h + (dir < 0 ? 180 : 0) + 360) % 360 };
}
/** Un viaje de prueba en curso sobre una de las rutas. */
export async function demoTrip(q: Q, k: { providerId: string; truckId: string; driverId: string }, dest: Dest, dir: 1 | -1, started: Date): Promise<string> {
  const id = randomUUID(), at = routeEnd(dest, dir > 0 ? -1 : 1), end = routeEnd(dest, dir), [a, b] = TOWNS[dest];
  const [n] = await q.query("select coalesce(max(substr(code, 8)::int), 0) + 1 as n from trips where demo and code ~ '^PRUEBA-[0-9]+$'");
  await q.query(`insert into trips(id, code, status, provider_id, truck_id, driver_id, origin_text, destination_text, destination_lat, destination_lon, started_at, start_lat, start_lon, created_at, received_at, dirty, demo)
    values ($1,$2,'EN_CURSO',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$10,$10,true,true)`, [id, `PRUEBA-${String(n!.n).padStart(2, '0')}`, k.providerId, k.truckId, k.driverId, dir > 0 ? a : b, dir > 0 ? b : a, end.lat, end.lon, started, at.lat, at.lon]);
  return id;
}
/** Llegó: sale de vuelta en un viaje nuevo. De cada camión quedan sus últimos dos viajes terminados, para no llenar la base. */
async function comeBack(ctx: Ctx, m: Moving, arrived: number) {
  await ctx.db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock(7102)');
    const [row] = await q.query(`select value from settings where key = 'demo' for update`), [was] = await q.query('select provider_id, status from trips where id = $1', [m.tripId]);
    // Entretanto se pudo quitar la demostración o salir de verdad con el camión.
    if (!row || !was || was.status === 'ANULADO' || (await q.query(`select 1 from trips where truck_id = $1 and (status = 'EN_CURSO' or not demo) limit 1`, [m.truckId]))[0]) return;
    const dir = m.dir === -1 ? 1 : -1, tripId = await demoTrip(q, { providerId: was.provider_id, truckId: m.truckId, driverId: m.driverId }, m.dest, dir, new Date(arrived + 60_000));
    await q.query(`update settings set value = $1::jsonb, updated_at = now() where key = 'demo'`, [JSON.stringify({ ...row.value, moving: row.value.moving.map((x: Moving) => (x.tripId === m.tripId ? { ...m, tripId, dir } : x)) })]);
    const old = (await q.query(`select id from trips where demo and truck_id = $1 and status = 'FINALIZADO' order by started_at desc offset 2`, [m.truckId])).map((r) => r.id);
    if (!old.length) return;
    for (const t of ['alerts', 'stops', 'trip_events', 'gps_points']) await q.query(`delete from ${t} where trip_id = any($1::uuid[])`, [old]);
    await q.query('update messages set trip_id = null where trip_id = any($1::uuid[])', [old]);
    await q.query('delete from trips where demo and id = any($1::uuid[])', [old]);
  });
}
/** Hace avanzar los viajes en curso de la demo hasta ahora. Al llegar, el camión vuelve por la misma ruta en un viaje nuevo.
 *  Solo mientras alguien usa el sistema: con nadie mirando no llena la base. Sigue donde estaba aunque el servidor se haya reiniciado. */
export async function moveDemo(ctx: Ctx, progress: Progress): Promise<void> {
  const [row] = await ctx.db.query(`select value from settings where key = 'demo'`), moving = (row?.value?.moving ?? []) as Moving[], now = +ctx.now();
  if (!moving.length || !(await ctx.db.query('select 1 from sessions where revoked_at is null and last_seen_at > $1 limit 1', [new Date(now - WATCHED_MS)]))[0]) return;
  for (const x of moving) {
    const [last] = await ctx.db.query(`select coalesce(p.seq, 0) as seq, coalesce(p.lat, t.start_lat) as lat, coalesce(p.lon, t.start_lon) as lon, coalesce(p.device_time, t.started_at) as device_time from trips t left join gps_points p on p.trip_id = t.id where t.id = $1 and t.status = 'EN_CURSO' order by p.device_time desc, p.seq desc limit 1`, [x.tripId]);
    if (!last) continue;
    const m = { ...x, still: Boolean(x.still) && !(x.until && now > x.until) }, dir = m.dir ?? 1;
    let t = Math.max(+last.device_time, now - MAX_BACK_MS), seq = last.seq as number; const every = (m.still || now - t > 120_000 ? SLOW_STEP_S : STEP_S) * 1000, points: GpsPoint[] = [];
    const total = LINES[m.dest].cum.at(-1)!, at = progress.get(m.tripId) ?? { s: locate(m.dest, [last.lat, last.lon]), dir };
    const arrived = (s: number) => (dir > 0 ? s >= total : s <= 0);
    while (t + every <= now) {
      t += every;
      if (!m.still) { at.s += at.dir * (KMH / 3.6) * (every / 1000); if (at.s >= total) { at.s = total; at.dir = -1; } else if (at.s <= 0) { at.s = 0; at.dir = 1; } }
      const p = m.still ? { lat: last.lat as number, lon: last.lon as number, heading: 0 } : pointAt(m.dest, at.s, at.dir);
      points.push({ id: randomUUID(), tripId: m.tripId, truckId: m.truckId, seq: ++seq, lat: p.lat, lon: p.lon, deviceTime: new Date(t).toISOString(), accuracyM: 6, speedMps: m.still ? 0 : KMH / 3.6, headingDeg: p.heading, altitudeM: 150, source: 'APP_ANDROID', batteryPct: 85, online: true, mocked: false });
      if (m.once && !m.still && arrived(at.s)) break;
    }
    if (!points.length) continue;
    const me: Me = { id: m.userId, username: 'demo', fullName: 'DEMO', role: 'CONDUCTOR', driverId: m.driverId, providerId: null, privacyAcceptedAt: null };
    await handleSync(ctx, me, { batchId: randomUUID(), deviceId: 'demo', sentAt: new Date(now).toISOString(), pendingAfter: 0, starts: [], points, events: [], finishes: [] });
    progress.set(m.tripId, at);
    if (m.once && !m.still && arrived(at.s)) {
      progress.delete(m.tripId);
      await handleSync(ctx, me, { batchId: randomUUID(), deviceId: 'demo', sentAt: new Date(now).toISOString(), pendingAfter: 0, starts: [], points: [], events: [], finishes: [{ tripId: m.tripId, finishedAt: points.at(-1)!.deviceTime, odometerEndKm: null, notes: null, lastSeq: seq }] });
      await comeBack(ctx, x, Date.parse(points.at(-1)!.deviceTime));
    }
  }
}
