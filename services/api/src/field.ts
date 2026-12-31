// Viajes que se inician, siguen y terminan desde el mapa.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { haversineM } from '@alas/core/gps';
import type { Me } from './auth.ts';
import { freeDemo } from './free-demo.ts';
import { audit, loadSettings, raiseAlert } from './context.ts';
import type { Ctx } from './context.ts';
import { toApi } from './db.ts';
import type { Q, Row } from './db.ts';
import { ApiError, bad, conflict, notFound } from './errors.ts';
import { processTrip } from './process.ts';
import { odo, uuid } from './schemas.ts';
import { activeOther, clearest, phoneNo, releaseConflicts, updateLive } from './sync.ts';
import { closeTrip, getTrip } from './trips.ts';

/** Proveedor al que está limitado el usuario; undefined = ve toda la flota. */
export function scopeOf(me: Me): string | undefined {
  if (me.role !== 'PROVEEDOR') return undefined;
  if (!me.providerId) throw new ApiError(403, 'SIN_PROVEEDOR', 'Tu usuario no tiene un proveedor asociado.');
  return me.providerId;
}
/** Un viaje ajeno se responde igual que uno que no existe. */
export async function assertVisible(ctx: Ctx, me: Me, tripId: string) {
  const scope = scopeOf(me);
  if (scope && !(await ctx.db.query('select 1 from trips where id = $1 and provider_id = $2', [tripId, scope]))[0]) throw notFound('el viaje');
}
const SEEN = ['id', 'code', 'status', 'linkState', 'providerId', 'providerName', 'truckId', 'plate', 'truckName', 'driverId', 'driverName', 'routeId', 'originPlaceId', 'destinationPlaceId', 'originName', 'destinationName', 'destinationLat', 'destinationLon',
  'scheduledFor', 'startedAt', 'finishedAt', 'durationS', 'odometerStartKm', 'odometerEndKm', 'gpsM', 'recognizedM', 'stopCount'];
/** Lo que ve el proveedor: su recorrido y sus km. Importes, notas internas y motivos de revisión quedan en la oficina. */
export function forProvider(t: any) {
  const out: Row = Object.fromEntries(SEEN.map((k) => [k, t[k] ?? null]));
  const stops = (t.stops ?? []).map(({ driverNote, operatorNote, alert, ...s }: any) => s);
  return { ...out, reviewReasons: [], ...(t.stops ? { stops, events: [], adjustments: [], extras: [] } : {}) };
}
/** El conductor ve su viaje, no lo que la oficina anota sobre él. */
export const forDriver = (t: any) => ({ ...t, operatorNotes: null, reviewReasons: [], closeReason: null, closedByName: null, voidReason: null });
const view = (me: Me, t: any) => (me.role === 'PROVEEDOR' ? forProvider(t) : t);

/** Próximas salidas, de la más cercana a la más lejana. Una atrasada sigue dos horas y después deja de contar. */
export async function upcoming(ctx: Ctx, me: Me) {
  const rows = await ctx.db.query(`select t.id, t.code, t.truck_id, t.scheduled_for, k.plate, k.model as truck_name, p.legal_name as provider_name, d.full_name as driver_name from trips t join trucks k on k.id = t.truck_id join providers p on p.id = t.provider_id join drivers d on d.id = t.driver_id
    where t.status = 'PROGRAMADO' and t.scheduled_for > $1 and ($2::uuid is null or t.provider_id = $2) order by t.scheduled_for, t.id limit 50`, [new Date(+ctx.now() - 2 * 3600_000), scopeOf(me) ?? null]);
  return { items: rows.map((r) => toApi(r)) };
}
/** Todo lo que hace falta para elegir con qué salir, con lo más probable ya sugerido. */
export async function startOptions(ctx: Ctx, me: Me, deviceId: string | null) {
  const scope = scopeOf(me) ?? null;
  const trucks = await ctx.db.query(`select k.id, k.plate, k.model as truck_name, coalesce(k.size, case when k.vehicle_type in ('CAMIONETA','FURGON','CAMION_LIVIANO') then 'CHICO' else 'GRANDE' end) as size, k.provider_id, p.legal_name as provider_name, a.driver_id,
      b.id as trip_id, b.code as trip_code, b.driver_name as trip_driver, b.started_at as trip_started_at, (b.device_id is not null and b.device_id = $2) as mine, (b.started_by is not null) as from_map,
      greatest(k.odometer_ref_km, (select max(t.odometer_end_km) from trips t where t.truck_id = k.id and t.status not in ('ANULADO','PROGRAMADO')))::float8 as odometer_km,
      (select t.destination_place_id from trips t where t.truck_id = k.id and t.started_at is not null and t.status <> 'ANULADO' and t.destination_place_id is not null order by t.started_at desc limit 1) as last_destination_id
    from trucks k join providers p on p.id = k.provider_id left join truck_assignments a on a.truck_id = k.id and a.valid_to is null
      left join lateral (select t.id, t.code, t.started_at, t.device_id, t.started_by, d.full_name as driver_name from trips t join drivers d on d.id = t.driver_id where t.truck_id = k.id and not t.demo and t.status = 'EN_CURSO' order by t.conflict_with nulls first limit 1) b on true
    where k.status = 'ACTIVO' and p.active and ($1::uuid is null or k.provider_id = $1) order by (b.id is not null), k.plate`, [scope, deviceId]);
  const drivers = await ctx.db.query(`select d.id, d.full_name, d.provider_id, (select k.plate from trips t join trucks k on k.id = t.truck_id where t.driver_id = d.id and t.status = 'EN_CURSO' limit 1) as busy_plate from drivers d where d.active and not d.demo and ($1::uuid is null or d.provider_id = $1) order by d.full_name`, [scope]);
  const planned = await ctx.db.query(`select t.id, t.code, t.truck_id, t.driver_id, t.destination_place_id, coalesce(pd.name, t.destination_text) as destination_name, t.scheduled_for from trips t left join places pd on pd.id = t.destination_place_id
    where t.status = 'PROGRAMADO' and ($1::uuid is null or t.provider_id = $1) order by t.scheduled_for limit 200`, [scope]);
  return { trucks: trucks.map((r) => toApi(r)), drivers: drivers.map((r) => toApi(r)), planned: planned.map((r) => toApi(r)) };
}

const lat = z.number().min(-90).max(90), lon = z.number().min(-180).max(180), num = z.number().nullable();
const device = z.string().trim().min(8).max(100);
export const StartBody = z.object({ truckId: uuid, driverId: uuid, plannedTripId: uuid.nullish(), destinationPlaceId: uuid.nullish(), destinationText: z.string().trim().max(200).nullish(), /** Dónde queda ese texto, si se lo marcó. */ destinationLat: lat.nullish(), destinationLon: lon.nullish(), odometerStartKm: odo.nullish(), lat: lat.nullish(), lon: lon.nullish(), deviceId: device.nullish(), /** La oficina avisa que este mismo equipo va en el camión. */ here: z.boolean().optional(),
  /** Lo pone el teléfono: repetir el pedido no crea otro viaje. */ id: uuid.nullish(), /** Salió sin conexión, a esta hora. */ startedAt: z.iso.datetime({ offset: true }).nullish() });
export const PointsBody = z.object({
  deviceId: device, pending: z.int().min(0).default(0),
  /** Se revisan de a uno: un punto malo no hace perder a los demás. */
  points: z.array(z.unknown()).max(500),
});
const PointIn = z.object({ id: uuid, seq: z.int().min(1).max(2_147_483_647), lat, lon, deviceTime: z.iso.datetime({ offset: true }), accuracyM: num, speedMps: num, headingDeg: num, altitudeM: num, batteryPct: num });
export const FinishBody = z.object({ deviceId: device.nullish(), finishedAt: z.iso.datetime({ offset: true }), odometerEndKm: odo.nullish() });

export async function startTrip(ctx: Ctx, me: Me, b: z.infer<typeof StartBody>) {
  const scope = scopeOf(me), now = ctx.now();
  // La oficina inicia el viaje, pero la ubicación la pone el teléfono que va en el camión, no la computadora. Salvo que diga que va con ese equipo.
  const carries = me.role === 'PROVEEDOR' || b.here === true, deviceId = carries ? b.deviceId ?? null : null;
  if (carries && !deviceId) throw bad('EQUIPO', 'No se pudo identificar este teléfono.');
  // Salió sin conexión: el viaje ya se está haciendo. Lo que choque queda para revisar, como en la app; no se rechaza.
  const late = !!(b.id && b.startedAt && deviceId), left = late ? new Date(Math.min(Date.parse(b.startedAt!), +now)) : now;
  const id = await ctx.db.tx(async (q) => {
    if (b.id) {
      if ((await q.query('select 1 from deleted_trips where id = $1', [b.id]))[0]) throw conflict('VIAJE_BORRADO', 'La oficina borró este viaje.');
      const [had] = await q.query('select provider_id, phones from trips where id = $1', [b.id]);
      if (had && ((scope && had.provider_id !== scope) || !deviceId || !had.phones.includes(deviceId))) throw conflict('ID_EN_USO', 'Ese viaje ya existe.');
      if (had) return b.id;
    }
    // Mismo orden que la sincronización de la app (conductor y después camión): dos salidas a la vez hacen fila.
    const [d] = await q.query('select id, provider_id, active, full_name from drivers where id = $1 for no key update', [b.driverId]);
    const [k] = await q.query('select k.id, k.plate, k.status, k.provider_id, p.active as provider_active from trucks k join providers p on p.id = k.provider_id where k.id = $1 for no key update of k', [b.truckId]);
    if (!k || (scope && k.provider_id !== scope)) throw notFound('el camión');
    await freeDemo(q, k.id);
    const [busy] = await q.query(`select t.id, t.code, t.device_id, d.full_name from trips t join drivers d on d.id = t.driver_id where t.truck_id = $1 and t.status = 'EN_CURSO' limit 1`, [k.id]);
    // La respuesta anterior se perdió y el teléfono vuelve a pedir: es el mismo viaje.
    if (!late && busy && deviceId && busy.device_id === deviceId) return busy.id as string;
    if (!late && busy) throw conflict('CAMION_EN_USO', `${k.plate} está en viaje con ${busy.full_name}. Se libera cuando finalice.`);
    if (!late && (k.status !== 'ACTIVO' || !k.provider_active)) throw conflict('CAMION_NO_DISPONIBLE', `${k.plate} no está disponible.`);
    if (!d || d.provider_id !== k.provider_id || (!late && !d.active)) throw conflict('CONDUCTOR_NO_DISPONIBLE', 'Ese conductor no es de este proveedor o está inactivo.');
    const [driving] = await q.query(`select k.plate from trips t join trucks k on k.id = t.truck_id where t.driver_id = $1 and t.status = 'EN_CURSO' limit 1`, [d.id]);
    if (!late && driving) throw conflict('CONDUCTOR_EN_VIAJE', `${d.full_name} ya está en viaje con ${driving.plate}.`);
    // Su viaje anterior todavía no avisó que terminó: ese teléfono lo puede cerrar igual.
    if (late) await q.query(`update trips set device_id = null where device_id = $1 and status = 'EN_CURSO'`, [deviceId]);
    else if (deviceId && (await q.query(`select 1 from trips where device_id = $1 and status = 'EN_CURSO'`, [deviceId]))[0]) throw conflict('EQUIPO_EN_VIAJE', 'Este teléfono ya sigue otro viaje. Finalizalo primero.');
    const other = late ? await activeOther(q, b.id!, k.id, d.id) : undefined;

    const at = b.lat != null && b.lon != null ? { lat: b.lat, lon: b.lon } : null, origin = at && (await placeAt(q, at));
    const spot = !b.destinationPlaceId && b.destinationText && b.destinationLat != null && b.destinationLon != null ? { lat: b.destinationLat, lon: b.destinationLon } : null;
    const vals = [d.id, b.destinationPlaceId ?? null, b.destinationPlaceId ? null : b.destinationText || null, left, at?.lat ?? null, at?.lon ?? null, b.odometerStartKm ?? null, me.id, deviceId, origin?.id ?? null, spot?.lat ?? null, spot?.lon ?? null];
    let tripId = '';
    if (b.plannedTripId) {
      const [p] = await q.query(`update trips set id = coalesce($16::uuid, id), status = 'EN_CURSO', driver_id = $1, destination_place_id = case when $3::text is null then coalesce($2::uuid, destination_place_id) end, destination_text = coalesce($3, destination_text), destination_lat = $11, destination_lon = $12, started_at = $4, start_lat = $5, start_lon = $6, odometer_start_km = $7, started_by = $8, device_id = $9,
        origin_place_id = coalesce($10::uuid, origin_place_id), received_at = $15, conflict_with = $17, dirty = true where id = $13 and status = 'PROGRAMADO' and truck_id = $14 returning id`, [...vals, b.plannedTripId, k.id, now, b.id ?? null, other?.id ?? null]);
      if (!p && !late) throw conflict('PROGRAMADO', 'Ese viaje programado ya no está disponible.');
      if (p) tripId = p.id;
    }
    if (!tripId) {
      tripId = b.id ?? randomUUID();
      await q.query(`insert into trips(id, status, provider_id, truck_id, driver_id, destination_place_id, destination_text, started_at, start_lat, start_lon, odometer_start_km, started_by, device_id, origin_place_id, destination_lat, destination_lon, created_at, received_at, conflict_with, dirty)
        values ($13,'EN_CURSO',$14,$15,$1,(select id from places where id = $2::uuid),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$16,$16,$17,true)`, [...vals, tripId, k.provider_id, k.id, now, other?.id ?? null]);
    }
    if (deviceId) await q.query('update trips set phones = array[$2] where id = $1', [tripId, deviceId]);
    if (other) {
      await q.query(`update trips set review_reasons = '["VIAJE_SIMULTANEO"]'::jsonb where id = $1`, [tripId]);
      await raiseAlert(q, { kind: 'CONFLICTO_VIAJE', tripId, truckId: k.id, providerId: k.provider_id, detail: `${k.plate}: viaje iniciado con ${other.code} todavía en curso.`, key: `conflicto:${tripId}` }, now);
    } else await updateLive(q, { truckId: k.id, tripId, phone: deviceId ? { pending: 0 } : null, now, state: at ? 'OK' : 'DESCONOCIDO', last: at && { ...at, speedMps: null, headingDeg: null, accuracyM: null, batteryPct: null, deviceTime: now.toISOString() } });
    await audit(q, me, 'INICIAR_VIAJE', 'trips', tripId, null, { truckId: k.id, driverId: d.id, plannedTripId: b.plannedTripId ?? null, odometerStartKm: b.odometerStartKm ?? null, ...(b.here ? { here: true } : {}), ...(late ? { startedAt: left.toISOString(), offline: true } : {}) });
    return tripId;
  });
  ctx.emitTruck(b.truckId);
  return { trip: view(me, await getTrip(ctx, id)), lastSeq: await lastSeq(ctx.db, id) };
}
const lastSeq = async (q: Q, id: string): Promise<number> => (await q.query(`select coalesce(max(seq), 0)::int as n from gps_points where trip_id = $1 and source = 'WEB'`, [id]))[0]!.n;
export async function placeAt(q: Q, at: { lat: number; lon: number }): Promise<Row | null> {
  const near = (await q.query('select id, lat, lon, radius_m from places where active')).map((p) => ({ id: p.id, out: haversineM(at, { lat: p.lat, lon: p.lon }) - p.radius_m }));
  return near.filter((p) => p.out <= 0).sort((a, z) => a.out - z.out)[0] ?? null;
}

async function mine(q: Q, me: Me, id: string): Promise<Row> {
  const [t] = await q.query('select id, truck_id, provider_id, status, started_at, finished_at, device_id, started_by, odometer_start_km, phones, closed_by, last_seq, recognized_source, conflict_with from trips where id = $1 for update', [id]), scope = scopeOf(me);
  if (!t || (scope && t.provider_id !== scope)) throw notFound('el viaje');
  return t;
}
const OTHER = () => conflict('OTRO_EQUIPO', 'Este viaje lo sigue otro teléfono.');

/** Otro teléfono del mismo proveedor sigue el viaje: el anterior se quedó sin batería, o lo inició la oficina. */
export async function takeTrip(ctx: Ctx, me: Me, id: string, deviceId: string) {
  const truckId = await ctx.db.tx(async (q) => {
    const t = await mine(q, me, id), now = ctx.now();
    if (t.status !== 'EN_CURSO') throw conflict('ESTADO', 'El viaje ya terminó.');
    if (t.device_id === deviceId) return t.truck_id as string;
    if (!t.started_by) throw conflict('VIAJE_DE_LA_APP', 'Este viaje lo sigue la app del conductor.');
    const [live] = await q.query('select last_contact from truck_live where truck_id = $1', [t.truck_id]), { alerts } = await loadSettings(q);
    if (t.device_id && live?.last_contact && +now - +live.last_contact < alerts.offlineMin * 60_000) throw OTHER();
    if ((await q.query(`select 1 from trips where device_id = $1 and status = 'EN_CURSO'`, [deviceId]))[0]) throw conflict('EQUIPO_EN_VIAJE', 'Este teléfono ya sigue otro viaje. Finalizalo primero.');
    // El de antes puede volver con señal: sus puntos se siguen recibiendo.
    if (t.device_id) await phoneNo(q, t, t.device_id);
    await phoneNo(q, t, deviceId);
    await q.query('update trips set device_id = $2 where id = $1', [id, deviceId]);
    await updateLive(q, { truckId: t.truck_id, tripId: id, phone: { pending: 0 }, now, state: null, last: null });
    await audit(q, me, 'CAMBIAR_TELEFONO', 'trips', id, null, null);
    return t.truck_id as string;
  });
  ctx.emitTruck(truckId);
  return { trip: view(me, await getTrip(ctx, id)), lastSeq: await lastSeq(ctx.db, id) };
}

const FUTURE_MS = 5 * 60_000;
export async function addPoints(ctx: Ctx, me: Me, id: string, b: z.infer<typeof PointsBody>) {
  const read = b.points.map((p) => PointIn.safeParse(p)), points = read.flatMap((r) => (r.success ? [r.data] : []));
  // Lo que no se guarda se dice: el teléfono lo aparta en vez de darlo por enviado.
  const rejected = b.points.flatMap((p, i) => (read[i]!.success ? [] : [(p as { id?: unknown } | null)?.id])).filter((x): x is string => typeof x === 'string');
  const { truckId, status, following } = await ctx.db.tx(async (q) => {
    const t = await mine(q, me, id), now = ctx.now(), current = t.device_id === b.deviceId;
    // El teléfono que lo seguía antes puede tener recorrido sin mandar: se guarda, aunque ya no sea el que sigue.
    if (!current && !t.phones.includes(b.deviceId)) throw OTHER();
    const out = { truckId: t.truck_id as string, status: t.status as string, following: current && t.status === 'EN_CURSO' };
    if (t.status === 'ANULADO') return out;
    const { tracking } = await loadSettings(q);
    // Solo lo ocurrido durante el viaje. Si lo cerró la oficina se guarda también lo de después: ella no sabía hasta dónde iba.
    const ok = points.filter((p) => { const at = Date.parse(p.deviceTime); return at >= +t.started_at - 60_000 && at <= +now + FUTURE_MS && (!t.finished_at || t.closed_by || at <= +t.finished_at); });
    const kept = new Set(ok.map((p) => p.id)); rejected.push(...points.filter((p) => !kept.has(p.id)).map((p) => p.id));
    if (ok.length) {
      await q.query(`insert into gps_points(id, trip_id, truck_id, seq, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg, altitude_m, source, battery_pct, online, mocked, phone)
        select id, $2, $3, seq, lat, lon, "deviceTime", $4, "accuracyM", "speedMps", "headingDeg", "altitudeM", 'WEB', "batteryPct", true, false, $5
        from jsonb_to_recordset($1::jsonb) as x(id uuid, seq int, lat float8, lon float8, "deviceTime" timestamptz, "accuracyM" float8, "speedMps" float8, "headingDeg" float8, "altitudeM" float8, "batteryPct" float8) on conflict (id) do nothing`, [JSON.stringify(ok), id, t.truck_id, now, await phoneNo(q, t, b.deviceId)]);
      await q.query('update trips set dirty = true, process_retry_at = null where id = $1', [id]);
    }
    if (out.following && !t.conflict_with) {
      const last = [...ok].sort((x, y) => Date.parse(x.deviceTime) - Date.parse(y.deviceTime)).at(-1) ?? null;
      await updateLive(q, { truckId: t.truck_id, tripId: id, phone: { pending: b.pending }, now, state: last ? (last.accuracyM != null && last.accuracyM > tracking.maxAccuracyM ? 'IMPRECISO' : 'OK') : null, last: clearest(ok, tracking), tracking });
    }
    return out;
  });
  ctx.emitTruck(truckId);
  return { ok: true, status, following, rejected };
}

export async function finishTrip(ctx: Ctx, me: Me, id: string, b: z.infer<typeof FinishBody>) {
  // La oficina no va en el camión: su cierre queda siempre para revisar. Menos el del equipo que ella misma llevó.
  const own = me.role !== 'PROVEEDOR' && b.deviceId ? (await ctx.db.query('select 1 from trips where id = $1 and device_id = $2 and started_by = $3', [id, b.deviceId, me.id]))[0] : null;
  if (me.role !== 'PROVEEDOR' && !own) return closeTrip(ctx, me, id, { finishedAt: b.finishedAt, odometerEndKm: b.odometerEndKm ?? null, reason: 'Finalizado desde el mapa' });
  const truckId = await ctx.db.tx(async (q) => {
    const t = await mine(q, me, id), now = ctx.now(), at = Date.parse(b.finishedAt);
    // Sin teléfono: el mismo ya salió en otro viaje, y ahora llega el cierre de este.
    if (!b.deviceId || (t.device_id !== b.deviceId && !(t.device_id === null && t.phones.includes(b.deviceId)))) throw OTHER();
    // La oficina lo cerró sin saber hasta dónde iba: el cierre del teléfono es el dato original, como en la app. Si ya se decidieron los km, no se toca.
    if (t.closed_by && t.last_seq == null && ['FINALIZADO', 'EN_REVISION'].includes(t.status) && t.recognized_source !== 'AJUSTE') {
      const end = new Date(Math.min(Math.max(at, +t.started_at), +now));
      await q.query('update trips set finished_at = $2, odometer_end_km = coalesce($3, odometer_end_km), last_seq = 0, dirty = true, process_retry_at = null where id = $1', [id, end, b.odometerEndKm ?? null]);
      await audit(q, me, 'CIERRE_TARDIO_DEL_TELEFONO', 'trips', id, { finishedAt: t.finished_at }, { finishedAt: end.toISOString(), odometerEndKm: b.odometerEndKm ?? null });
      await releaseConflicts(q, id, end, now);
      return t.truck_id as string;
    }
    // Se perdió la respuesta anterior: ya está.
    if (['FINALIZADO', 'EN_REVISION'].includes(t.status)) return null;
    if (t.status !== 'EN_CURSO') throw conflict('ESTADO', 'El viaje ya está cerrado.');
    if (b.odometerEndKm != null && t.odometer_start_km != null && b.odometerEndKm < Number(t.odometer_start_km)) throw bad('ODOMETRO', 'El odómetro final es menor al de salida.');
    const end = new Date(Math.min(Math.max(at, +t.started_at), +now));
    await q.query(`update trips set status = 'FINALIZADO', finished_at = $2, odometer_end_km = $3, dirty = true, process_retry_at = null where id = $1`, [id, end, b.odometerEndKm ?? null]);
    await q.query('update truck_live set trip_id = null where trip_id = $1', [id]);
    await releaseConflicts(q, id, end, now);
    await audit(q, me, 'FINALIZAR_VIAJE', 'trips', id, null, { finishedAt: end.toISOString(), odometerEndKm: b.odometerEndKm ?? null });
    return t.truck_id as string;
  });
  if (truckId) {
    // Se mide acá mismo para mostrar los km al terminar; si falla, queda marcado y se reintenta solo.
    try { await processTrip(ctx, id); } catch (e) { console.error('[finalizar] viaje', id, e); }
    ctx.emitTruck(truckId);
  }
  return view(me, await getTrip(ctx, id));
}
