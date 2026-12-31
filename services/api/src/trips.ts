import { randomUUID } from 'node:crypto';
import { simplify } from '@alas/core/gps';
import { resolveTariff } from '@alas/core/settlement';
import type { GpsPoint, Tariff, VehicleType } from '@alas/core/types';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import type { Me } from './auth.ts';
import { audit, loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { ApiError, bad, conflict, notFound } from './errors.ts';
import { measureTrip, processTrip } from './process.ts';
import { streetShape } from './trails.ts';
import type { Measured } from './process.ts';
import { releaseConflicts } from './sync.ts';

const TRIP = `select t.id, t.code, t.status, t.demo, t.provider_id, p.legal_name as provider_name, t.truck_id, k.plate, k.model as truck_name, k.vehicle_type, t.driver_id, d.full_name as driver_name, t.route_id,
  t.origin_place_id, t.destination_place_id, coalesce(po.name, t.origin_text) as origin_name, coalesce(pd.name, t.destination_text) as destination_name, t.scheduled_for, t.started_at, t.finished_at,
  extract(epoch from t.finished_at - t.started_at)::float8 as duration_s, t.odometer_start_km::float8 as odometer_start_km, t.odometer_end_km::float8 as odometer_end_km,
  t.gps_m, t.gps_source, t.coverage::float8 as coverage, t.route_m, t.recognized_m, t.recognized_source, (select count(*)::int from stops s where s.trip_id = t.id) as stop_count,
  t.conflict_with, t.close_reason, (select u.full_name from users u where u.id = t.closed_by) as closed_by_name, coalesce(pd.lat, t.destination_lat) as destination_lat, coalesce(pd.lon, t.destination_lon) as destination_lon, t.review_reasons, t.notes, t.operator_notes, t.void_reason, t.validation, t.start_lat, t.start_lon, l.last_contact, l.pending_count
  from trips t join providers p on p.id = t.provider_id join trucks k on k.id = t.truck_id join drivers d on d.id = t.driver_id
  left join places po on po.id = t.origin_place_id left join places pd on pd.id = t.destination_place_id left join truck_live l on l.truck_id = t.truck_id and l.trip_id = t.id`;

export const linkState = (r: Row, now: Date, offlineMin: number) =>
  !r.last_contact || +now - +r.last_contact > offlineMin * 60_000 ? 'SIN_CONEXION' : r.pending_count > 0 ? 'PENDIENTE_SYNC' : 'EN_LINEA';
const shape = (r: Row, now: Date, offlineMin: number, full = false) => {
  const { last_contact, pending_count, validation, ...rest } = r;
  return { ...toApi(rest), linkState: r.status === 'EN_CURSO' ? linkState(r, now, offlineMin) : null, ...(full ? { validation } : {}) };
};

export interface TripFilter { ids?: string[] | undefined; /** Sin los viajes de prueba. */ real?: boolean; status?: string; providerId?: string; truckId?: string; driverId?: string; from?: string; to?: string; q?: string; limit: number; offset: number; }
export async function listTrips(ctx: Ctx, f: TripFilter) {
  const w: string[] = [], v: unknown[] = [];
  const add = (sql: string, x: unknown) => { v.push(x); w.push(sql.replaceAll('?', `$${v.length}`)); };
  if (f.real) w.push('not t.demo');
  if (f.ids) add('t.id = any(?::uuid[])', f.ids);
  if (f.status) add('t.status = any(?::text[])', f.status.split(','));
  if (f.providerId) add('t.provider_id = ?', f.providerId);
  if (f.truckId) add('t.truck_id = ?', f.truckId);
  if (f.driverId) add('t.driver_id = ?', f.driverId);
  if (f.from) add(`(coalesce(t.started_at, t.scheduled_for) at time zone 'America/Asuncion')::date >= ?::date`, f.from);
  if (f.to) add(`(coalesce(t.started_at, t.scheduled_for) at time zone 'America/Asuncion')::date <= ?::date`, f.to);
  if (f.q) add(`(t.code ilike ? or k.plate ilike ? or k.model ilike ? or p.legal_name ilike ? or d.full_name ilike ?)`, `%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
  const { alerts } = await loadSettings(ctx.db);
  const rows = await ctx.db.query(`${TRIP} ${w.length ? 'where ' + w.join(' and ') : ''} order by coalesce(t.started_at, t.scheduled_for, t.created_at) desc, t.id limit ${f.limit + 1} offset ${f.offset}`, v);
  return { items: rows.slice(0, f.limit).map((r) => shape(r, ctx.now(), alerts.offlineMin)), nextCursor: rows.length > f.limit ? String(f.offset + f.limit) : null };
}
export async function getTrip(ctx: Ctx, id: string) {
  const [r] = await ctx.db.query(`${TRIP} where t.id = $1`, [id]);
  if (!r) throw notFound('el viaje');
  const { alerts } = await loadSettings(ctx.db);
  const list = async (sql: string) => (await ctx.db.query(sql, [id])).map((x) => toApi(x));
  return {
    ...shape(r, ctx.now(), alerts.offlineMin, true),
    stops: await list(`select s.*, p.name as place_name from stops s left join places p on p.id = s.place_id where s.trip_id = $1 order by s.started_at`),
    events: await list('select * from trip_events where trip_id = $1 order by occurred_at'),
    adjustments: await list('select a.*, u.full_name as user_name from km_adjustments a join users u on u.id = a.user_id where a.trip_id = $1 order by a.created_at'),
    extras: await list('select e.id, e.trip_id, e.kind, e.amount_minor::text, e.currency, e.reason, e.created_at, e.settlement_item_id, u.full_name as user_name from settlement_extras e join users u on u.id = e.created_by where e.trip_id = $1 order by e.created_at'),
  };
}
export const withoutLocations = (t: any) => ({ ...t, startLat: null, startLon: null, stops: t.stops.map((s: any) => ({ ...s, lat: null, lon: null, placeId: null, placeName: null })), events: t.events.map((e: any) => ({ ...e, lat: null, lon: null })) });
/** Hasta acá el recorrido va completo; más largo, se aligera para dibujarlo. */
const FULL_TRACK = 2000, TRACK_TOLERANCE_M = 10, TRACK_EVERY_MS = 60_000;
/**
 * Puntos que hacen falta para ver el recorrido: los que le dan forma (10 m, cerca del error del GPS), las puntas de cada hueco
 * y al menos uno por minuto, para que la reproducción no salte. La medición ya está hecha con todos.
 */
function forDrawing({ points, result }: Measured, verdict: Map<string, string>): GpsPoint[] {
  if (points.length <= FULL_TRACK) return points;
  const after = new Set(result.gaps.map((g) => g.toPointId)), keep = new Set([points[0]!.id, points.at(-1)!.id, ...result.gaps.flatMap((g) => [g.fromPointId, g.toPointId])]);
  const runs: GpsPoint[][] = [[]];
  for (const p of points) if (verdict.get(p.id) === 'OK') { if (after.has(p.id)) runs.push([]); runs.at(-1)!.push(p); }
  for (const r of runs) for (const p of simplify(r, TRACK_TOLERANCE_M)) keep.add(p.id);
  const last = { drawn: -Infinity, other: -Infinity };
  return points.filter((p) => {
    const kind = verdict.get(p.id) === 'OK' ? 'drawn' : 'other', t = Date.parse(p.deviceTime);
    if (!keep.has(p.id) && t - last[kind] < TRACK_EVERY_MS) return false;
    last[kind] = t;
    return true;
  });
}
export async function getTrack(ctx: Ctx, id: string) {
  if (!(await ctx.db.query('select 1 from trips where id = $1', [id]))[0]) throw notFound('el viaje');
  const m = await measureTrip(ctx.db, ctx.db, id, await loadSettings(ctx.db));
  if (!m) return { source: null, points: [], gaps: [] };
  const verdict = new Map(m.result.verdicts.map((v) => [v.id, v.verdict])), cum = new Map(m.result.cumulative.map((c) => [c.id, c.distanceM]));
  const drawn = forDrawing(m, verdict), shape = await streetShape(ctx, m, new Set(drawn.map((p) => p.id)));
  return { source: m.source, points: drawn.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, t: p.deviceTime, speedMps: p.speedMps, accuracyM: p.accuracyM, verdict: verdict.get(p.id)!, cumM: cum.get(p.id) ?? null, ...(shape.has(p.id) ? { via: shape.get(p.id) } : {}) })), gaps: m.result.gaps };
}

const lock = async (q: Q, id: string) => { const [t] = await q.query('select * from trips where id = $1 for update', [id]); if (!t) throw notFound('el viaje'); return t; };

export async function createTrip(ctx: Ctx, me: Me, b: { truckId: string; driverId: string; routeId?: string | null; originPlaceId?: string | null; destinationPlaceId?: string | null; originText?: string | null; destinationText?: string | null; scheduledFor: string }) {
  const id = randomUUID();
  await ctx.db.tx(async (q) => {
    const [a] = await q.query('select provider_id from truck_assignments where truck_id = $1 and driver_id = $2 and valid_to is null', [b.truckId, b.driverId]);
    if (!a) throw conflict('SIN_ASIGNACION', 'Ese conductor no está asignado a ese camión.');
    const [r] = b.routeId ? await q.query('select * from routes where id = $1 and active', [b.routeId]) : [];
    if (b.routeId && !r) throw notFound('la ruta');
    await q.query(`insert into trips(id, status, provider_id, truck_id, driver_id, route_id, origin_place_id, destination_place_id, origin_text, destination_text, scheduled_for, route_m, created_at) values ($1,'PROGRAMADO',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, a.provider_id, b.truckId, b.driverId, b.routeId ?? null, r?.origin_place_id ?? b.originPlaceId ?? null, r?.destination_place_id ?? b.destinationPlaceId ?? null, b.originText ?? null, b.destinationText ?? null, b.scheduledFor, r?.planned_m ?? null, ctx.now()]);
    await audit(q, me, 'PROGRAMAR_VIAJE', 'trips', id, null, b);
  });
  return getTrip(ctx, id);
}
/** Un viaje de prueba no toca nada de plata. */
const notDemo = (t: Row) => { if (t.demo) throw conflict('ES_PRUEBA', 'Es un viaje de prueba: no se aprueba ni se paga.'); };
export async function adjustKm(ctx: Ctx, me: Me, id: string, correctedM: number, reason: string) {
  await ctx.db.tx(async (q) => {
    const t = await lock(q, id); notDemo(t);
    if (!['FINALIZADO', 'EN_REVISION'].includes(t.status)) throw conflict('ESTADO', 'Solo se ajustan viajes finalizados sin aprobar.');
    await q.query('insert into km_adjustments(trip_id, previous_m, corrected_m, reason, user_id, created_at) values ($1,$2,$3,$4,$5,$6)', [id, t.recognized_m, correctedM, reason, me.id, ctx.now()]);
    await q.query(`update trips set recognized_m = $2, recognized_source = 'AJUSTE', status = 'FINALIZADO' where id = $1`, [id, correctedM]);
    await audit(q, me, 'AJUSTAR_KM', 'trips', id, { recognizedM: t.recognized_m }, { recognizedM: correctedM, reason });
  });
  return getTrip(ctx, id);
}

interface Priced { truck_id: string; provider_id: string; route_id: string | null; started_at: Date }
export const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Asuncion' });
/** Lee tarifas y tipos de camión una sola vez y devuelve cómo resolver cada viaje, sin ir a la base por cada uno. */
export async function tariffBook(q: Q, trips: Priced[]) {
  const uniq = (k: 'truck_id' | 'provider_id') => [...new Set(trips.map((t) => t[k]))];
  const tariffs = (await q.query(`select id, truck_id, provider_id, vehicle_type, route_id, price_per_km::text, fixed_minor::text, currency, valid_from::text, valid_to::text, active from tariffs where active and (truck_id is null or truck_id = any($1::uuid[])) and (provider_id is null or provider_id = any($2::uuid[]))`, [uniq('truck_id'), uniq('provider_id')])).map((r) => toApi<Tariff>(r));
  const type = new Map((await q.query('select id, vehicle_type from trucks where id = any($1::uuid[])', [uniq('truck_id')])).map((k) => [k.id as string, k.vehicle_type as VehicleType]));
  // La tarifa es la vigente el día de salida, en hora de Paraguay.
  return (t: Priced) => resolveTariff({ truckId: t.truck_id, providerId: t.provider_id, vehicleType: type.get(t.truck_id)!, routeId: t.route_id, date: localDay.format(t.started_at) },
    tariffs.filter((r) => (r.truckId == null || r.truckId === t.truck_id) && (r.providerId == null || r.providerId === t.provider_id)));
}
export const tariffFor = async (q: Q, t: Priced) => (await tariffBook(q, [t]))(t);
export const tariffError = (r: { error: string }, code: string) => conflict(r.error, r.error === 'SIN_TARIFA' ? `${code}: sin tarifa para esa fecha.` : `${code}: dos tarifas con igual prioridad. Cerrá una.`);

export async function approveTrip(ctx: Ctx, me: Me, id: string) {
  await ctx.db.tx(async (q) => {
    const t = await lock(q, id); notDemo(t);
    if (!['FINALIZADO', 'EN_REVISION'].includes(t.status)) throw conflict('ESTADO', `Un viaje ${t.status} no se puede aprobar.`);
    if (t.dirty) throw conflict('PROCESANDO', 'Están entrando datos. Probá en unos segundos.');
    const r = await tariffFor(q, t as any);
    // A precio fijo el importe no depende de los km: se puede aprobar sin reconocerlos.
    if (t.recognized_m == null && ('error' in r || r.tariff.pricePerKm != null)) throw conflict('SIN_KM', 'Primero hay que reconocer los km del viaje.');
    if ('error' in r) throw tariffError(r, t.code);
    await q.query(`update trips set status = 'APROBADO' where id = $1`, [id]);
    await audit(q, me, 'APROBAR_VIAJE', 'trips', id, { status: t.status, reviewReasons: t.review_reasons }, { status: 'APROBADO', recognizedM: t.recognized_m, tariffId: r.tariff.id });
  });
  return getTrip(ctx, id);
}
export async function voidTrip(ctx: Ctx, me: Me, id: string, reason: string) {
  await ctx.db.tx(async (q) => {
    const t = await lock(q, id);
    if (['LIQUIDADO', 'ANULADO'].includes(t.status)) throw conflict('ESTADO', `Un viaje ${t.status} no se puede anular.`);
    if ((await q.query('select 1 from settlement_items where trip_id = $1 and not voided', [id]))[0]) throw conflict('EN_LIQUIDACION', 'Anulá primero su pago.');
    await q.query(`update trips set status = 'ANULADO', void_reason = $2 where id = $1`, [id, reason]);
    await q.query('update truck_live set trip_id = null where trip_id = $1', [id]);
    // Anulado, no hubo dos viajes a la vez.
    await releaseConflicts(q, id, new Date(0), ctx.now(), 'El otro viaje se anuló.');
    await audit(q, me, 'ANULAR_VIAJE', 'trips', id, { status: t.status }, { status: 'ANULADO', reason });
  });
  return getTrip(ctx, id);
}
/**
 * Borra un viaje hecho para probar, con su recorrido, y saca al camión del mapa si estaba ahí solo por ese viaje.
 * Con plata o km decididos no se borra nunca. Lo que se borró queda anotado en la auditoría.
 */
export async function deleteTrip(ctx: Ctx, me: Me, id: string) {
  const truck = await ctx.db.tx(async (q) => {
    const t = await lock(q, id), has = async (sql: string) => Boolean((await q.query(sql, [id]))[0]);
    if (t.demo) throw conflict('ES_DEMO', 'Es de la demostración: se quita entera desde Ajustes, Datos.');
    if (t.status === 'EN_CURSO') throw conflict('VIAJE_EN_CURSO', 'Está en curso. Primero cerralo o anulalo.');
    if (!['PROGRAMADO', 'FINALIZADO', 'EN_REVISION', 'ANULADO'].includes(t.status)) throw conflict('ESTADO', 'Ya está aprobado para pagar: no se puede borrar.');
    if (await has('select 1 from settlement_items where trip_id = $1') || await has('select 1 from settlement_extras where trip_id = $1')) throw conflict('EN_LIQUIDACION', 'Figura en un pago: no se puede borrar.');
    if (await has('select 1 from km_adjustments where trip_id = $1')) throw conflict('KM_DECIDIDOS', 'Tiene km ajustados a mano: no se puede borrar. Anulalo.');
    await releaseConflicts(q, id, new Date(0), ctx.now(), 'El otro viaje se borró.');
    await q.query('update trips set conflict_with = null where conflict_with = $1', [id]);
    await q.query('update messages set trip_id = null where trip_id = $1', [id]);
    await q.query('update truck_live set trip_id = null where trip_id = $1', [id]);
    for (const table of ['alerts', 'stops', 'trip_events']) await q.query(`delete from ${table} where trip_id = $1`, [id]);
    const gone = await q.query('delete from gps_points where trip_id = $1 returning device_time', [id]);
    await q.query('delete from trips where id = $1', [id]);
    await q.query('insert into deleted_trips(id, deleted_at, deleted_by) values ($1,$2,$3) on conflict do nothing', [id, ctx.now(), me.id]);
    // La posición que dejó ese viaje vuelve a la anterior; si no había otra, el camión no está en el mapa.
    if (gone.length) {
      const [live] = await q.query('select gps_time from truck_live where truck_id = $1 for update', [t.truck_id]);
      if (live?.gps_time && gone.some((g) => +g.device_time === +live.gps_time)) {
        const [was] = await q.query('select lat, lon, speed_mps, heading_deg, accuracy_m, battery_pct, device_time, received_at from gps_points where truck_id = $1 order by device_time desc limit 1', [t.truck_id]);
        if (was) await q.query('update truck_live set lat = $2, lon = $3, speed_mps = $4, heading_deg = $5, accuracy_m = $6, battery_pct = $7, gps_time = $8, last_contact = $9 where truck_id = $1', [t.truck_id, was.lat, was.lon, was.speed_mps, was.heading_deg, was.accuracy_m, was.battery_pct, was.device_time, was.received_at]);
        else await q.query('delete from truck_live where truck_id = $1', [t.truck_id]);
      }
    }
    await audit(q, me, 'BORRAR_VIAJE', 'trips', id, { code: t.code, status: t.status, truckId: t.truck_id, driverId: t.driver_id, startedAt: t.started_at, finishedAt: t.finished_at, gpsM: t.gps_m, points: gone.length, voidReason: t.void_reason }, null);
    return t.truck_id as string;
  });
  ctx.emitTruck(truck);
  return { ok: true };
}
/** Cierre desde la oficina, cuando el teléfono no puede: perdido, roto o el conductor olvidó finalizar. Siempre pasa por revisión. */
export async function closeTrip(ctx: Ctx, me: Me, id: string, b: { finishedAt: string; odometerEndKm: number | null; reason: string }) {
  const end = new Date(b.finishedAt);
  const truck = await ctx.db.tx(async (q) => {
    const t = await lock(q, id), now = ctx.now();
    if (t.status !== 'EN_CURSO') throw conflict('ESTADO', 'Solo se cierra un viaje en curso.');
    if (end < t.started_at) throw bad('FECHA', 'La llegada es anterior a la salida.');
    if (+end > +now + 60_000) throw bad('FECHA', 'La llegada no puede ser futura.');
    if (b.odometerEndKm != null && b.odometerEndKm < Number(t.odometer_start_km)) throw bad('ODOMETRO', 'El odómetro final es menor al de salida.');
    await q.query(`update trips set status = 'FINALIZADO', finished_at = $2, odometer_end_km = $3, closed_by = $4, close_reason = $5, dirty = true, process_retry_at = null where id = $1`, [id, end, b.odometerEndKm, me.id, b.reason]);
    await q.query('update truck_live set trip_id = null where trip_id = $1', [id]);
    await releaseConflicts(q, id, end, now);
    await audit(q, me, 'CERRAR_VIAJE', 'trips', id, { status: t.status }, { status: 'FINALIZADO', ...b });
    return t.truck_id as string;
  });
  // Se mide acá mismo para devolver el viaje ya revisado; si falla, queda marcado y se reintenta solo.
  try { await processTrip(ctx, id); } catch (e) { console.error('[cerrar] viaje', id, e); }
  ctx.emitTruck(truck);
  return getTrip(ctx, id);
}
export async function addExtra(ctx: Ctx, me: Me, id: string, b: { kind: string; amountMinor: string; currency: string; reason: string }) {
  if (b.kind !== 'AJUSTE' && BigInt(b.amountMinor) <= 0n) throw bad('IMPORTE', 'El importe tiene que ser mayor que cero.');
  await ctx.db.tx(async (q) => {
    const t = await lock(q, id); notDemo(t);
    if (['PROGRAMADO', 'LIQUIDADO', 'ANULADO'].includes(t.status) || (await q.query('select 1 from settlement_items where trip_id = $1 and not voided', [id]))[0]) throw conflict('ESTADO', 'El viaje ya no admite adicionales.');
    const r = t.started_at ? await tariffFor(q, t as any) : null;
    if (b.kind !== 'AJUSTE' && r && !('error' in r) && r.tariff.currency !== b.currency) throw conflict('MONEDA', `Cargalo en ${r.tariff.currency}, como la tarifa.`);
    await q.query('insert into settlement_extras(trip_id, kind, amount_minor, currency, reason, created_by, created_at) values ($1,$2,$3::bigint,$4,$5,$6,$7)', [id, b.kind, b.amountMinor, b.currency, b.reason, me.id, ctx.now()]);
    await audit(q, me, 'AGREGAR_ADICIONAL', 'trips', id, null, b);
  });
  return getTrip(ctx, id);
}
export async function noteOn(ctx: Ctx, me: Me, table: 'trips' | 'stops', id: string, column: 'operator_notes' | 'operator_note', text: string | null) {
  await ctx.db.tx(async (q) => {
    const [r] = await q.query(`select ${column} as v from ${table} where id = $1 for update`, [id]);
    if (!r) throw notFound(table === 'trips' ? 'el viaje' : 'la parada');
    await q.query(`update ${table} set ${column} = $2 where id = $1`, [id, text]);
    await audit(q, me, 'OBSERVACION', table, id, { nota: r.v }, { nota: text });
  });
  return { ok: true };
}

export async function liveTrucks(ctx: Ctx, truckIds?: string[], providerId?: string) {
  const { alerts, tracking } = await loadSettings(ctx.db), now = ctx.now();
  const rows = await ctx.db.query(`select k.id as truck_id, k.plate, k.model as truck_name, coalesce(k.size, case when k.vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO') then 'CHICO' else 'GRANDE' end) as size, p.id as provider_id, p.legal_name as provider_name, d.full_name as driver_name, t.id as trip_id, t.code as trip_code, coalesce(t.demo, false) as demo,
      coalesce(po.name, t.origin_text) as origin_name, coalesce(pd.name, t.destination_text) as destination_name, coalesce(pd.lat, t.destination_lat) as destination_lat, coalesce(pd.lon, t.destination_lon) as destination_lon, l.lat, l.lon, l.heading_deg, l.speed_mps, l.accuracy_m, l.battery_pct,
      coalesce(t.gps_m, 0) as distance_m, t.started_at, l.gps_time, l.last_contact, coalesce(l.pending_count, 0) as pending_count, coalesce(l.gps_state, 'DESCONOCIDO') as gps_state,
      h.started_at is not null as stopped, h.started_at as stopped_at
    from trucks k left join truck_live l on l.truck_id = k.id and ($2::uuid is null or not exists (select 1 from trips x where x.id = l.trip_id and x.demo)) left join trips t on t.id = l.trip_id and t.status = 'EN_CURSO'
      -- Si al camión lo pasaron a otra empresa en pleno viaje, ese viaje lo sigue viendo solo la que salió.
      join providers p on p.id = coalesce(t.provider_id, k.provider_id)
      left join truck_assignments a on a.truck_id = k.id and a.valid_to is null left join drivers d on d.id = coalesce(t.driver_id, a.driver_id)
      left join lateral (select s.started_at from stops s where s.trip_id = t.id and s.ended_at is null order by s.started_at desc limit 1) h on true
      left join places po on po.id = t.origin_place_id left join places pd on pd.id = t.destination_place_id
    where k.status = 'ACTIVO' and ($1::uuid[] is null or k.id = any($1::uuid[])) and ($2::uuid is null or p.id = $2) order by k.plate`, [truckIds ?? null, providerId ?? null]);
  return rows.map((r) => ({
    ...toApi(r), linkState: linkState(r, now, alerts.offlineMin),
    // Si el teléfono se comunica pero su última posición es vieja, lo que falta es GPS y no internet.
    gpsState: r.trip_id && r.gps_time && r.last_contact && +r.last_contact - +r.gps_time > tracking.gapS * 1000 && r.pending_count === 0 ? 'SIN_SENAL' : r.gps_state,
  }));
}
export { ApiError };
