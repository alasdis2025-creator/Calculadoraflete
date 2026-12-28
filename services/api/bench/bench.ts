// Medición de rendimiento, con datos inventados en una base PGlite en memoria. No toca .data, la demo ni sus puertos.
//   npm run bench -w @alas/api                          todo, ~1 minuto y medio
//   node bench/bench.ts --solo=viaje,panel              solo esas partes: viaje, panel, flota, vivo, telefono
//   node bench/bench.ts --explain                       agrega el plan de la consulta más lenta de cada pedido
//   node bench/bench.ts --puntos=500000 --json=res.json menos o más volumen (500.000 usa ~1 GB), y resultados en un archivo
// PGlite es un solo proceso y corre dentro de Node: sirve para comparar antes y después, no para dimensionar el servidor.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
import { processTrack } from '@alas/core/gps';
import { DEFAULT_TRACKING } from '@alas/core/types';
import type { GpsPoint } from '@alas/core/types';
import { buildApp } from '../src/app.ts';
import { migrate, openPglite } from '../src/db.ts';
import type { Db, Q } from '../src/db.ts';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const only = arg('solo')?.split(','), wants = (k: string) => !only || only.includes(k);
const EXPLAIN = process.argv.includes('--explain'), POINTS = Number(arg('puntos') ?? 500_000), WINDOW_S = Number(arg('ventana') ?? 10);
const TRUCKS = 100, TRIPS = 3_000, DAY = 86_400_000, t00 = performance.now();
const results: Record<string, unknown> = {};
const say = (s = '') => console.log(s);
const title = (s: string) => say(`\n── ${s} (${((performance.now() - t00) / 1000).toFixed(0)} s, ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB)`);
const show = (key: string, rows: Record<string, unknown>[]) => { results[key] = rows; console.table(rows); };
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (v: number[], p: number) => { const s = v.toSorted((a, b) => a - b); return r1(s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)] ?? 0); };

// ── Base medida: cuenta consultas y tiempo dentro de la base.
const raw = await openPglite(); await migrate(raw);
const seen = { n: 0, ms: 0, worst: { ms: 0, sql: '', params: [] as unknown[] | undefined } };
const timed = (q: Q): Q => ({ query: async (sql, params) => { const t = performance.now(); try { return await q.query(sql, params) as any; } finally { const ms = performance.now() - t; seen.n++; seen.ms += ms; if (ms > seen.worst.ms) seen.worst = { ms, sql, params }; } } });
const db: Db = { ...timed(raw), tx: (fn) => raw.tx((q) => fn(timed(q))), exec: raw.exec, close: raw.close };
const measure = async <T>(fn: () => Promise<T>) => { Object.assign(seen, { n: 0, ms: 0, worst: { ms: 0, sql: '', params: [] } }); const t = performance.now(), out = await fn(); return { out, ms: performance.now() - t, db: seen.ms, n: seen.n, worst: seen.worst }; };

const { app, processDirty, evaluateAlerts } = await buildApp({ db });
const call = async (as: string, method: 'GET' | 'POST', url: string, payload?: any) => {
  const r = await app.inject({ method, url: '/v1' + url, payload, headers: { authorization: `Bearer ${as}` } });
  if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body.slice(0, 300)}`);
  return r;
};

// ── Recorrido inventado: rumbo que cambia de a poco, 40 a 80 km/h, ruido de GPS y 15 min detenido cada 3 h. Siempre el mismo.
let rnd = 7; const rand = () => { rnd = (rnd * 48271) % 2147483647; return rnd / 2147483647; };
interface Step { lat: number; lon: number; kmh: number; heading: number; still: boolean }
function route(n: number): Step[] {
  let lat = -25.3, lon = -57.4, h = 90; const out: Step[] = [];
  for (let i = 0; i < n; i++) {
    const still = i % 1080 >= 990, kmh = still ? 0 : 60 + 20 * Math.sin(i / 70);
    h += (rand() - 0.5) * 14 + (90 - h) * 0.01;
    const m = (kmh / 3.6) * 10; lat += (m * Math.cos((h * Math.PI) / 180)) / 110_574; lon += (m * Math.sin((h * Math.PI) / 180)) / 100_600;
    out.push({ lat: lat + (rand() - 0.5) * 6e-5, lon: lon + (rand() - 0.5) * 6e-5, kmh, heading: (h + 360) % 360, still });
  }
  return out;
}
const LINE = route(9_000);
const points = (tripId: string, truckId: string, startMs: number, from: number, to: number): GpsPoint[] => LINE.slice(from, to).map((s, k) => ({
  id: randomUUID(), tripId, truckId, seq: from + k + 1, lat: s.lat, lon: s.lon, deviceTime: new Date(startMs + (from + k) * 10_000).toISOString(), accuracyM: 8, speedMps: s.kmh / 3.6,
  headingDeg: s.heading, altitudeM: 120, source: 'APP_ANDROID', batteryPct: 80, online: true, mocked: false }));
const batch = (b: object) => ({ batchId: randomUUID(), deviceId: 'bench', sentAt: new Date().toISOString(), pendingAfter: 0, starts: [], points: [], events: [], finishes: [], ...b });

// ── Maestros
const id = (kind: number, n: number) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = (n: number | string) => `bench-${n}`, sha = (s: string) => createHash('sha256').update(s).digest('hex');
const providerOf = (n: number) => (n <= 40 ? 1 : 2 + (n % 19));
const start = (n: number, tripId: string, startedMs: number) => ({ id: tripId, truckId: id(3, n), driverId: id(4, n), plannedTripId: null, startedAt: new Date(startedMs).toISOString(), odometerStartKm: 50_000, originPlaceId: id(5, 1), destinationPlaceId: id(5, 2), originText: null, destinationText: null, startLat: -25.3, startLon: -57.4 });
await raw.tx(async (q) => {
  for (const [u, role] of [['admin', 'ADMIN'], ['oper', 'OPERADOR'], ['fin', 'FINANZAS']] as const) {
    const [x] = await q.query(`insert into users(username, full_name, role, password_hash) values ($1, $1, $2, 'x') returning id`, [u, role]);
    await q.query(`insert into sessions(token_hash, user_id, expires_at) values ($1, $2, now() + interval '9 days')`, [sha(token(u)), x!.id]);
  }
  for (let p = 1; p <= 20; p++) await q.query('insert into providers(id, legal_name, ruc) values ($1,$2,$3)', [id(1, p), `Proveedor ${String(p).padStart(2, '0')}`, `8000${p}-0`]);
  // El camión 101 es para el viaje largo; los otros 100, la flota.
  for (let n = 1; n <= TRUCKS + 1; n++) {
    const pid = id(1, providerOf(n));
    await q.query(`insert into users(id, username, full_name, role, password_hash) values ($1, $2, $2, 'CONDUCTOR', 'x')`, [id(2, n), `chofer${n}`]);
    await q.query(`insert into sessions(token_hash, user_id, expires_at) values ($1, $2, now() + interval '9 days')`, [sha(token(n)), id(2, n)]);
    await q.query(`insert into trucks(id, plate, provider_id, vehicle_type) values ($1,$2,$3,'CAMION_MEDIANO')`, [id(3, n), `BEN${String(n).padStart(3, '0')}`, pid]);
    await q.query('insert into drivers(id, user_id, provider_id, full_name) values ($1,$2,$3,$4)', [id(4, n), id(2, n), pid, `Conductor ${n}`]);
    await q.query(`insert into truck_assignments(truck_id, provider_id, driver_id, valid_from) values ($1,$2,$3, now() - interval '400 days')`, [id(3, n), pid, id(4, n)]);
  }
  for (let n = 1; n <= 30; n++) await q.query('insert into places(id, name, kind, lat, lon, radius_m) values ($1,$2,$3,$4,$5,300)', [id(5, n), `Lugar ${n}`, n === 1 ? 'DEPOSITO' : 'CLIENTE', -25.3 + n / 50, -57.4 + n / 9]);
  await q.query(`insert into tariffs(id, price_per_km, currency, valid_from) values ($1, 4800, 'PYG', '2020-01-01')`, [id(6, 0)]);
  for (let p = 1; p <= 20; p++) await q.query(`insert into tariffs(id, provider_id, price_per_km, currency, valid_from) values ($1,$2,$3,'PYG','2020-01-01')`, [id(6, p), id(1, p), 4800 + p * 50]);
});

/** Cómo se reparte el tiempo de un recálculo: base y lo que Node hace por su cuenta (motor, JSON). */
const split = (m: { ms: number; db: number; n: number }) => ({ ms: r1(m.ms), base: r1(m.db), node: r1(m.ms - m.db), consultas: m.n });

// ── 1. Un viaje de 24 h que crece de a 500 puntos
if (wants('viaje')) {
  title('1. Un viaje que crece hasta 8.640 puntos, en lotes de 500');
  const n = TRUCKS + 1, trip = randomUUID(), t0 = Date.now() - 8_640 * 10_000, rows: Record<string, unknown>[] = [];
  await call(token(n), 'POST', '/sync', batch({ starts: [start(n, trip, t0)] })); await processDirty();
  let total = 0;
  for (let from = 0; from < 8_640; from += 500) {
    const to = Math.min(8_640, from + 500), b = batch({ points: points(trip, id(3, n), t0, from, to) });
    const s = await measure(() => call(token(n), 'POST', '/sync', b)), p = await measure(processDirty);
    total += p.ms;
    if ([500, 2_000, 4_000, 6_000, 8_640].includes(to)) rows.push({ puntos: to, 'sync ms': r1(s.ms), 'recálculo ms': r1(p.ms), 'en la base': r1(p.db), 'en Node': r1(p.ms - p.db), consultas: p.n });
  }
  show('viaje', rows); say(`Recálculos de los 18 lotes: ${r1(total)} ms en total.`);
  const again: any[] = [];
  for (let k = 0; k < 7; k++) { await call(token(n), 'POST', '/sync', batch({ points: points(trip, id(3, n), t0, 8_640 + k * 3, 8_643 + k * 3) })); again.push(await measure(processDirty)); }
  again.sort((a, b) => a.ms - b.ms); show('viaje_goteo', [{ caso: 'viaje de 8.640 puntos + 3 puntos nuevos (mediana de 7)', ...split(again[3]) }]);
  const pts = points(trip, id(3, n), t0, 0, 8_640), cpu: number[] = [];
  for (let k = 0; k < 5; k++) { const t = performance.now(); processTrack(pts, DEFAULT_TRACKING); cpu.push(performance.now() - t); }
  say(`Solo processTrack con 8.640 puntos: ${pct(cpu, 0.5)} ms (mediana de 5).`);
  const m: any[] = []; for (let k = 0; k < 5; k++) m.push(await measure(() => call(token('oper'), 'GET', `/trips/${trip}/track`)));
  m.sort((a, b) => a.ms - b.ms); const body: Buffer = m[2].out.rawPayload;
  show('track', [{ pedido: 'GET /trips/:id/track (viaje de 24 h)', ...split(m[2]), puntos: m[2].out.json().points.length, KB: Math.round(body.length / 1024), 'KB con gzip': Math.round(gzipSync(body).length / 1024) }]);
  await call(token('admin'), 'POST', `/trips/${trip}/void`, { reason: 'Fin de la medición del viaje largo' });
}

// ── Volumen: 100 viajes en curso largos + 2.900 terminados
const ACTIVE = Math.min(3_000, Math.floor((POINTS * 0.6) / TRUCKS)), SHORT = Math.floor((POINTS - ACTIVE * TRUCKS) / (TRIPS - TRUCKS)), activeStart = Date.now() - ACTIVE * 10_000 - 30_000, trips = (n: number) => id(7, n);
if (['panel', 'flota', 'vivo'].some(wants)) {
  const verdicts = processTrack(points(trips(1), id(3, 1), activeStart, 0, ACTIVE), DEFAULT_TRACKING);
  // Carga directa: sin triggers ni claves foráneas, solo para llegar rápido al volumen.
  await raw.exec(`set session_replication_role = replica; create temp table line(i int primary key, lat float8, lon float8, v float8, verdict text)`);
  await raw.query(`insert into line select * from jsonb_to_recordset($1::jsonb) as x(i int, lat float8, lon float8, v float8, verdict text)`, [JSON.stringify(LINE.slice(0, ACTIVE).map((s, i) => ({ i, lat: s.lat, lon: s.lon, v: s.kmh / 3.6, verdict: verdicts.verdicts[i]!.verdict })))]);
  const base = Date.now(), all = Array.from({ length: TRIPS }, (_, k) => {
    const n = (k % TRUCKS) + 1, lap = Math.floor(k / TRUCKS), active = lap === 0, begin = active ? activeStart : base - lap * DAY - 6 * 3600_000, pts = active ? ACTIVE : SHORT;
    const m = Math.round(verdicts.cumulative.findLast((c, i) => i < pts)!.distanceM), st = active ? 'EN_CURSO' : ['LIQUIDADO', 'LIQUIDADO', 'APROBADO', 'FINALIZADO', 'APROBADO', 'LIQUIDADO', 'EN_REVISION', 'APROBADO', 'LIQUIDADO', 'FINALIZADO'][(k * 7 + lap) % 10]!;
    return { id: trips(k + 1), status: st, p: id(1, providerOf(n)), k: id(3, n), d: id(4, n), s: new Date(begin).toISOString(), f: active ? null : new Date(begin + pts * 10_000).toISOString(), o1: active ? null : 50_000 + Math.round(m / 1000), pts, m, r: active || st === 'EN_REVISION' ? null : m };
  });
  for (let i = 0; i < all.length; i += 500) await raw.query(`with x as (select * from jsonb_to_recordset($1::jsonb) as x(id uuid, status text, p uuid, k uuid, d uuid, s timestamptz, f timestamptz, o1 numeric, pts int, m int, r int)),
    t as (insert into trips(id, status, provider_id, truck_id, driver_id, origin_place_id, destination_place_id, started_at, finished_at, odometer_start_km, odometer_end_km, last_seq, gps_m, recognized_m, recognized_source, gps_source, coverage, created_at, received_at)
      select id, status, p, k, d, '${id(5, 1)}', '${id(5, 2)}', s, f, 50000, o1, pts, m, r, case when r is not null then 'SUGERIDO' end, 'APP', 1, s, s from x)
    insert into gps_points(id, trip_id, truck_id, seq, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg, altitude_m, source, battery_pct, online, mocked, verdict)
      select gen_random_uuid(), x.id, x.k, i + 1, lat, lon, x.s + i * interval '10 s', x.s, 8, v, 90, 120, 'APP_ANDROID', 80, true, false, l.verdict from x join line l on l.i < x.pts`, [JSON.stringify(all.slice(i, i + 500))]);
  await raw.exec(`
    insert into truck_live(truck_id, trip_id, lat, lon, gps_time, last_contact, gps_state) select truck_id, id, -25.3, -57.4, now(), now(), 'OK' from trips where status = 'EN_CURSO';
    insert into stops(trip_id, lat, lon, started_at, ended_at, duration_s, kind) select id, -25.3, -57.4, started_at + g * interval '5 min', started_at + g * interval '5 min' + interval '4 min', 240, 'NORMAL' from trips, generate_series(1, 2) g where status not in ('EN_CURSO', 'ANULADO');
    insert into trip_events(id, trip_id, kind, occurred_at) select gen_random_uuid(), id, 'RED_PERDIDA', started_at + g * interval '4 min' from trips, generate_series(1, 10) g where started_at is not null;
    insert into km_adjustments(trip_id, previous_m, corrected_m, reason, user_id) select id, gps_m, gps_m, 'Corregido con el odómetro', (select id from users where username = 'admin') from trips where status = 'LIQUIDADO' and hashtext(id::text) % 4 = 0;
    insert into alerts(kind, trip_id, truck_id, provider_id, detail, dedupe_key, created_at, resolved_at) select 'PARADA_PROLONGADA', id, truck_id, provider_id, 'Detenido 50 min fuera de un lugar conocido. Para revisar.', 'b' || g || id, started_at + interval '1 h', case when random() > 0.06 then now() end from trips, generate_series(1, 2) g where started_at is not null;
    insert into settlements(id, provider_id, period_from, period_to, currency, status, created_by) select gen_random_uuid(), p.id, current_date - 60, current_date, 'PYG', 'APROBADA', (select id from users where username = 'fin') from providers p, generate_series(1, 5);
    insert into settlement_items(settlement_id, trip_id, gps_m, recognized_m, tariff_id, tariff_level, price_per_km, currency, base_minor, total_minor)
      select (select id from settlements s where s.provider_id = t.provider_id order by md5(s.id::text || t.id) limit 1), id, gps_m, recognized_m, '${id(6, 0)}', 'GENERAL', 4800, 'PYG', recognized_m * 5, recognized_m * 5 from trips t where status = 'LIQUIDADO';
    insert into settlement_extras(trip_id, kind, amount_minor, currency, reason, created_by) select id, 'PEAJE', 15000, 'PYG', 'Peaje de la ruta', (select id from users where username = 'fin') from trips where status = 'APROBADO' and hashtext(id::text) % 3 = 0;
    set session_replication_role = origin; analyze;`);
  const [c] = await raw.query(`select (select count(*)::int from trips) as viajes, (select count(*)::int from gps_points) as puntos, (select count(*)::int from stops) as paradas, (select count(*)::int from alerts) as alertas, pg_size_pretty(pg_database_size(current_database())) as base`);
  title(`Volumen cargado: ${JSON.stringify(c)}`); results.volumen = c;
}

const plan = async (w: { sql: string; params: unknown[] | undefined }) => { say(`\n${w.sql.replace(/\s+/g, ' ').slice(0, 300)}`); await raw.exec('begin'); try { for (const r of await raw.query(`explain (analyze, costs off, timing on) ${w.sql}`, w.params)) say('   ' + r['QUERY PLAN']); } finally { await raw.exec('rollback'); } };
// ── 2. Consultas del panel
if (wants('panel')) {
  title('2. Pedidos del panel (mediana de 7)');
  const month = new Date(Date.now() - 12 * DAY).toISOString().slice(0, 7), rows: Record<string, unknown>[] = [], plans: any[] = [];
  const bench = async (name: string, fn: () => Promise<any>, reps = 7, before?: () => Promise<unknown>) => {
    const m: any[] = []; for (let k = 0; k < reps; k++) { await before?.(); m.push(await measure(fn)); }
    m.sort((a, b) => a.ms - b.ms); const x = m[Math.floor(reps / 2)], size = x.out?.rawPayload?.length;
    rows.push({ pedido: name, ...split(x), KB: size ? Math.round(size / 1024) : null }); plans.push([name, x.worst]);
  };
  const get = (as: string, url: string) => bench(`GET ${url}`.replaceAll(/[0-9a-f]{8}-[-0-9a-f]{27}/g, ':id'), () => call(token(as), 'GET', url));
  // Cada sincronización vence la caché del recorrido de ese camión: se imita tocando su última comunicación.
  const tracks = () => call(token('oper'), 'GET', '/live/tracks'), touch = (n: number) => () => raw.query(`update truck_live set last_contact = clock_timestamp() where truck_id in (select truck_id from truck_live order by truck_id limit ${n})`);
  await bench('GET /live/tracks (cambiaron 100 viajes)', tracks, 3, touch(100)); await bench('GET /live/tracks (cambiaron 50)', tracks, 3, touch(50)); await bench('GET /live/tracks (sin cambios)', tracks, 3);
  await get('oper', '/live'); await get('oper', '/dashboard'); await get('oper', '/trips?limit=100'); await get('oper', '/trips?limit=100&cursor=2000'); await get('oper', `/trips?limit=100&truckId=${id(3, 7)}`);
  await get('oper', '/trips?limit=100&status=APROBADO'); await get('oper', '/trips?limit=100&q=ben042'); await get(token(1).replace('bench-', ''), '/driver/trips');
  await get('oper', `/trips/${trips(1)}`); await get('oper', `/trips/${trips(1)}/track`); await get('oper', '/alerts?limit=100'); await get('oper', '/alerts?open=true&limit=100'); await get('oper', `/alerts?limit=100&truckId=${id(3, 7)}`);
  await get('fin', `/reports/monthly?month=${month}`); await get('fin', '/settlements');
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10); let size = 0;
  const make = () => call(token('fin'), 'POST', '/settlements', { providerId: id(1, 1), from: day(Date.now() - 60 * DAY), to: day(Date.now()), currency: 'PYG' });
  const made: any[] = []; for (let k = 0; k < 3; k++) { const m = await measure(make), s = m.out.json(); size = s.items.length; made.push(m); if (k < 2) await call(token('admin'), 'POST', `/settlements/${s.id}/void`, { reason: 'Se repite la medición' }); else await get('fin', `/settlements/${s.id}`); }
  made.sort((a, b) => a.ms - b.ms); rows.push({ pedido: `POST /settlements (${size} viajes)`, ...split(made[1]), KB: Math.round(made[1].out.rawPayload.length / 1024) }); plans.push(['POST /settlements', made[1].worst]);
  await bench('evaluateAlerts (cada 60 s)', evaluateAlerts);
  const n = TRUCKS + 1; let t = Date.now() - 3 * 3600_000;
  await bench('POST /sync con salida, 3 puntos y fin', () => {
    const trip = randomUUID(); t += 600_000;
    return call(token(n), 'POST', '/sync', batch({ starts: [start(n, trip, t)], points: points(trip, id(3, n), t, 0, 3), finishes: [{ tripId: trip, finishedAt: new Date(t + 60_000).toISOString(), odometerEndKm: 50_001, notes: null, lastSeq: 3 }] }));
  });
  show('panel', rows);
  if (EXPLAIN) for (const [name, w] of plans) { say(`\n### ${name}: ${r1(w.ms)} ms`); await plan(w).catch((e) => say(`   (sin plan: ${e.message})`)); }
}

// ── 3. Flota sincronizando cada 30 s, con el recálculo cada 2 s como en server.ts
const sent = new Map<number, number>();
const drip = (n: number) => { const from = ACTIVE + (sent.get(n) ?? 0); sent.set(n, from - ACTIVE + 3); return call(token(n), 'POST', '/sync', batch({ points: points(trips(n), id(3, n), activeStart, from, from + 3) })); };
if (wants('flota')) {
  title(`3. Camiones a la vez, viajes de ~${ACTIVE} puntos, lote de 3 puntos cada 30 s; ventana de ${WINDOW_S} s`);
  const rows: Record<string, unknown>[] = [];
  for (const [n, map] of [[50, false], [100, false], [100, true]] as const) {
    const sync: number[] = [], live: number[] = [], work: number[] = [], h = monitorEventLoopDelay({ resolution: 10 }), jobs: Promise<unknown>[] = [], t0 = performance.now() + 50, elu = performance.eventLoopUtilization();
    // La espera cuenta desde la hora en que el pedido tenía que salir: si el proceso estaba trabado, se ve.
    const at = (ms: number, into: number[], fn: () => Promise<unknown>) => jobs.push(new Promise<void>((ok, bad) => setTimeout(() => { fn().then(() => { into.push(performance.now() - t0 - ms); ok(); }, bad); }, t0 + ms - performance.now())));
    let off = false; const loop = (async () => { while (!off) { await new Promise((r) => setTimeout(r, 2_000)); const t = performance.now(); if (await processDirty()) work.push(performance.now() - t); } })();
    h.enable();
    for (let ms = 0, k = 0; ms < WINDOW_S * 1000; ms += 30_000 / n, k++) at(ms, sync, () => drip((k % n) + 1));
    for (let ms = 250; ms < WINDOW_S * 1000; ms += 500) at(ms, live, () => call(token('oper'), 'GET', '/live'));
    if (map) at(3_000, [], () => call(token('oper'), 'GET', '/live/tracks'));
    await Promise.all(jobs); h.disable(); off = true; const busy = performance.eventLoopUtilization(elu).utilization; await loop;
    rows.push({ camiones: n, 'panel pide recorridos': map ? 'sí' : 'no', lotes: sync.length, 'sync p50': pct(sync, 0.5), 'sync p95': pct(sync, 0.95), 'live p50': pct(live, 0.5), 'live p95': pct(live, 0.95), 'traba máx. ms': r1(h.max / 1e6), 'proceso ocupado %': Math.round(busy * 100), 'vuelta de recálculo ms': pct(work, 0.5) });
  }
  show('flota', rows);
}

// ── 4. Eventos en vivo con varios paneles
if (wants('vivo')) {
  title('4. SSE: 10 lotes seguidos y un recálculo, según paneles abiertos');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as AddressInfo).port, rows: Record<string, unknown>[] = [], idle = () => new Promise((r) => setTimeout(r, 700));
  for (const n of [0, 1, 10, 30]) {
    const got = Array.from({ length: n }, () => 0);
    const open = await Promise.all(got.map((_, i) => new Promise<http.ClientRequest>((ok) => { const rq = http.get({ port, host: '127.0.0.1', path: '/v1/live/stream', agent: false, headers: { authorization: `Bearer ${token('oper')}` } }, (r) => { r.on('error', () => {}); r.on('data', (d) => { got[i]! += String(d).split('event: truck').length - 1; }); ok(rq); }); rq.on('error', () => {}); })));
    await processDirty(); await idle(); got.fill(0);
    // Tiempo de proceso ocupado, no de reloj: los avisos salen en paralelo y esperan turno en la base.
    const elu = performance.eventLoopUtilization(), m = await measure(async () => { for (let k = 1; k <= 10; k++) await drip(k); await processDirty(); await idle(); });
    rows.push({ paneles: n, consultas: m.n, 'ms ocupado': r1(performance.eventLoopUtilization(elu).active), 'avisos por panel': n ? got[0] : null });
    for (const r of open) r.destroy(); await idle();
  }
  show('vivo', rows);
}
await app.close(); await raw.close();

// ── 5. Teléfono: el código real de apps/mobile sobre node:sqlite. El disco de esta PC no es el de un teléfono: importa cómo crece, no el valor.
if (wants('telefono')) {
  title('5. Teléfono: costo por punto guardado (node:sqlite en disco, sin SQLCipher)');
  const root = '../../../apps/mobile', { Store } = await import(`${root}/src/data/store.ts`), { SyncEngine } = await import(`${root}/src/data/sync.ts`), { nodeDb } = await import(`${root}/test/helpers.ts`);
  const dir = mkdtempSync(join(tmpdir(), 'alas-bench-')), rows: Record<string, unknown>[] = []; let now = Date.now() - DAY, kb = 0, size = 0, posts = 0, lost = true;
  const tel = nodeDb(join(dir, 'tel.db')), store = new Store(tel, { now: () => now, uuid: randomUUID });
  const engine = new SyncEngine(store, { now: () => now, uuid: randomUUID, rand: () => 0.5, session: async () => ({ token: 'x', driverId: 'd' }), onUnauthorized: async () => {}, post: async (b: any) => {
    if (lost) throw new Error('sin red'); posts++; size = b.points.length; kb = JSON.stringify(b).length / 1024;
    return { status: 200, body: { batchId: b.batchId, serverTime: new Date(now).toISOString(), acked: { starts: b.starts.map((x: any) => x.id), points: b.points.map((x: any) => x.id), events: [], finishes: [] }, rejected: [], config: DEFAULT_TRACKING } };
  } });
  const trip = store.startTrip({ driverId: 'd', truckId: 'k', plate: 'BEN001', plannedTripId: null, odometerStartKm: 1, originPlaceId: null, destinationPlaceId: null, originText: null, destinationText: null, originLabel: null, destinationLabel: null, startFix: null });
  const CTX = { source: 'APP_ANDROID', batteryPct: 80, online: false }, fix = (s: Step) => ({ t: (now += 10_000), lat: s.lat, lon: s.lon, accuracyM: 8, speedMps: s.kmh / 3.6, headingDeg: s.heading, altitudeM: 120, mocked: false });
  let done = 0;
  for (const goal of [500, 4_000, 8_640]) {
    // Se llega al tamaño de una vez y se miden los últimos 200, guardados de a uno como hace la app.
    store.addPoints(trip.id, LINE.slice(done, goal - 200).map(fix), CTX); store.distanceM(trip.id);
    const save: number[] = [], dist: number[] = [], pend: number[] = [];
    for (const s of LINE.slice(goal - 200, goal)) {
      const t = performance.now(); store.addPoints(trip.id, [fix(s)], CTX); const u = performance.now(); store.distanceM(trip.id); const v = performance.now(); store.pendingCount('d');
      save.push(u - t); dist.push(v - u); pend.push(performance.now() - v);
    }
    done = goal; rows.push({ 'puntos en el teléfono': goal, 'guardar p50': pct(save, 0.5), 'guardar p95': pct(save, 0.95), 'distancia p50': pct(dist, 0.5), 'contar pendientes p50': pct(pend, 0.5) });
  }
  show('telefono', rows); lost = false;
  const t = performance.now(); await engine.sync({ force: true }); const all = performance.now() - t, full = kb * (500 / Math.max(1, size));
  say(`Vuelve la red con 8.640 puntos pendientes: ${posts} envíos seguidos, ${r1(all)} ms de trabajo del teléfono (sin red). Un lote de 500 puntos pesa ~${Math.round(full)} KB.`); results.telefono_envio = { posts, ms: r1(all), kbLote500: Math.round(full) };
  tel.close(); rmSync(dir, { recursive: true, force: true });
}
title('Fin');
const out = arg('json'); if (out) writeFileSync(out, JSON.stringify(results, null, 1));
