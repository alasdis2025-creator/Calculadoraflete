import type { SyncAck, SyncReject, TrackingConfig } from '@alas/core/types';
import { freeDemo } from './free-demo.ts';
import type { z } from 'zod';
import type { Q, Row } from './db.ts';
import type { Me } from './auth.ts';
import { audit, loadSettings, raiseAlert } from './context.ts';
import type { Ctx } from './context.ts';
import { SBatch, SEvent, SFinish, SPoint, SStart } from './schemas.ts';
import { ApiError } from './errors.ts';
import { placeAt } from './field.ts';

/** Viajes que parecían simultáneos solo porque este fin llegó después: si salieron más tarde, no había conflicto. */
export async function releaseConflicts(q: Q, tripId: string, finishedAt: Date, now: Date, why = 'El viaje anterior había terminado antes; su cierre llegó después.') {
  for (const c of await q.query('select id, truck_id, driver_id, started_at, status from trips where conflict_with = $1 order by started_at for update', [tripId])) {
    // Sí se superpusieron: queda para revisar, pero el que sigue andando vuelve al mapa.
    if (+c.started_at < +finishedAt) { if (c.status === 'EN_CURSO' && !(await activeOther(q, c.id, c.truck_id, c.driver_id))) await q.query('update trips set conflict_with = null, dirty = true where id = $1', [c.id]); continue; }
    const other = c.status === 'EN_CURSO' ? await activeOther(q, c.id, c.truck_id, c.driver_id) : undefined;
    if (other) { await q.query('update trips set conflict_with = $2 where id = $1', [c.id, other.id]); continue; }
    await q.query(`update trips set conflict_with = null, review_reasons = review_reasons - 'VIAJE_SIMULTANEO', dirty = true where id = $1`, [c.id]);
    await q.query(`update alerts set resolved_at = $2, resolution = $3 where dedupe_key = $1 and resolved_at is null`, [`conflicto:${c.id}`, now, why]);
  }
}
export async function activeOther(q: Q, id: string, truckId: string, driverId: string): Promise<Row | undefined> {
  return (await q.query(`select id, code from trips where status = 'EN_CURSO' and conflict_with is null and id <> $1 and (truck_id = $2 or driver_id = $3) limit 1`, [id, truckId, driverId]))[0];
}

/** Número de este teléfono dentro del viaje, desde 1. El viaje ya está tomado por la transacción. */
export async function phoneNo(q: Q, trip: Row, deviceId: string): Promise<number> {
  const known = (trip.phones as string[]).indexOf(deviceId);
  if (known >= 0) return known + 1;
  await q.query('update trips set phones = array_append(phones, $2) where id = $1', [trip.id, deviceId]);
  return trip.phones.push(deviceId);
}

type Start = z.infer<typeof SStart>; type Finish = z.infer<typeof SFinish>; type Point = z.infer<typeof SPoint>;
const ms = (t: string | Date) => +new Date(t);
/** Margen para un reloj apenas adelantado. */
const FUTURE_MS = 5 * 60_000;

/**
 * Recibe un lote del teléfono. Todo corre en UNA transacción: se confirma (`acked`) solo lo que quedó guardado,
 * y si algo falla antes del commit el teléfono no recibe confirmación y reenvía el mismo lote.
 * Un ítem que la base no admite se rechaza solo; no arrastra al resto.
 */
export async function handleSync(ctx: Ctx, me: Me, body: unknown): Promise<SyncAck> {
  if (!me.driverId) throw new ApiError(403, 'SIN_CONDUCTOR', 'Tu usuario no tiene un conductor asociado.');
  const b = SBatch.parse(body), driverId = me.driverId;
  const out = await ctx.db.tx((q) => receive(ctx, q, me, driverId, b));
  for (const t of out.trucks) ctx.emitTruck(t);
  return out.ack;
}

async function receive(ctx: Ctx, q: Q, me: Me, driverId: string, b: z.infer<typeof SBatch>) {
  const now = ctx.now(), rejected: SyncReject[] = [];
  const acked: SyncAck['acked'] = { starts: [], points: [], events: [], finishes: [] };
  const reject = (id: string, code: string, message: string, retryable = false) => { rejected.push({ id, code, message, retryable }); };
  const original = new Map<string, string>(); // el teléfono recibe el id tal como lo mandó
  const parseAll = <T>(items: unknown[], schema: z.ZodType<T>, key: string): T[] => items.flatMap((it) => {
    const raw = String((it as any)?.[key] ?? ''), r = schema.safeParse(it);
    original.set(raw.toLowerCase(), raw);
    if (r.success) return [r.data];
    reject(raw, 'DATO_INVALIDO', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 300));
    return [];
  });
  // De un viaje que el Administrador borró no se guarda nada más: se confirma para que el teléfono no insista.
  const starts = parseAll(b.starts, SStart, 'id').sort((x, y) => ms(x.startedAt) - ms(y.startedAt)), points = parseAll(b.points, SPoint, 'id');
  const events = parseAll(b.events, SEvent, 'id'), finishes = parseAll(b.finishes, SFinish, 'tripId').sort((x, y) => ms(x.finishedAt) - ms(y.finishedAt));
  const sent = [...new Set([...starts.map((s) => s.id), ...[...points, ...events, ...finishes].map((x) => x.tripId)].filter((x): x is string => !!x))];
  const erased = new Set((await q.query('select id from deleted_trips where id = any($1::uuid[])', [sent])).map((r) => r.id as string)), ignored: SyncAck['acked'] = { starts: [], points: [], events: [], finishes: [] };
  if (erased.size) {
    const drop = <T>(list: T[], trip: (x: T) => string | null, key: (x: T) => string, to: string[]) => { for (let i = list.length - 1; i >= 0; i--) if (erased.has(trip(list[i]!) ?? '')) to.push(key(list.splice(i, 1)[0]!)); };
    drop(starts, (x) => x.id, (x) => x.id, ignored.starts); drop(points, (x) => x.tripId, (x) => x.id, ignored.points); drop(events, (x) => x.tripId, (x) => x.id, ignored.events); drop(finishes, (x) => x.tripId, (x) => x.tripId, ignored.finishes);
  }
  /** Aísla un ítem: si la base lo rechaza, se deshace solo eso. Un interbloqueo sí corta todo, para repetir la transacción. */
  const guard = async (fn: () => Promise<void>): Promise<string | null> => {
    await q.query('savepoint item');
    try { await fn(); await q.query('release savepoint item'); return null; } catch (e: any) {
      if (!/^(22|23|P0)/.test(e?.code ?? '')) throw e;
      await q.query('rollback to savepoint item');
      return String(e.message).slice(0, 200);
    }
  };
  const NOT_STORED = 'El servidor no pudo guardar este dato: ';

  const settings = await loadSettings(q);
  // Serializa los lotes del mismo conductor: dos envíos a la vez no compiten.
  await q.query('select id from drivers where id = $1 for no key update', [driverId]);

  // Inicios y fines en orden cronológico: el fin del viaje anterior va antes que la salida del siguiente.
  const doneFinish = new Set<string>();
  const finish = async (f: Finish) => {
    doneFinish.add(f.tripId);
    const n = acked.finishes.length, err = await guard(() => applyFinish(f));
    if (err) { acked.finishes.length = n; reject(f.tripId, 'NO_GUARDADO', NOT_STORED + err); }
  };
  for (const s of starts) {
    for (const f of finishes) if (!doneFinish.has(f.tripId) && ms(f.finishedAt) <= ms(s.startedAt) && (await q.query(`select 1 from trips where id = $1 and status <> 'PROGRAMADO'`, [f.tripId]))[0]) await finish(f);
    const err = await guard(() => applyStart(s));
    if (err) reject(s.id, 'NO_GUARDADO', NOT_STORED + err);
  }

  const ids = [...new Set([...points.map((p) => p.tripId), ...events.map((e) => e.tripId)].filter((x): x is string => !!x))];
  const trips = new Map((await q.query('select id, truck_id, driver_id, status, phones from trips where id = any($1::uuid[]) for update', [ids])).map((t) => [t.id as string, t]));
  const okPoints: Point[] = [], phone = new Map<string, number>(), deviceId = b.deviceId.replaceAll('\0', '');
  for (const p of points) {
    const t = own(p.id, trips.get(p.tripId ?? ''));
    if (!t) continue;
    if (t.truck_id !== p.truckId) reject(p.id, 'CAMION_DISTINTO', 'El punto es de otro camión que el del viaje.'); else okPoints.push(p);
  }
  if (okPoints.length) {
    for (const tripId of new Set(okPoints.map((p) => p.tripId!))) phone.set(tripId, await phoneNo(q, trips.get(tripId)!, deviceId));
    // Primero todos juntos; si la base rechaza alguno, de a uno para apartar solo el culpable.
    if (await guard(() => insertPoints(okPoints))) for (const p of okPoints) { const err = await guard(() => insertPoints([p])); if (err) reject(p.id, 'NO_GUARDADO', NOT_STORED + err); }
    // Se confirma leyendo lo guardado, no por no haber fallado: un id repetido con otro contenido no se da por recibido.
    const failed = new Set(rejected.map((r) => r.id)), stored = new Map((await q.query('select id, trip_id, seq from gps_points where id = any($1::uuid[])', [okPoints.map((p) => p.id)])).map((r) => [r.id, r]));
    const seen = new Set<string>();
    for (const p of okPoints) {
      if (failed.has(p.id)) continue;
      const r = stored.get(p.id);
      if (r && r.trip_id === p.tripId && r.seq === p.seq) { if (!seen.has(p.id)) { seen.add(p.id); acked.points.push(p.id); } } else reject(p.id, 'ID_EN_USO', 'Ese identificador ya pertenece a otro punto.');
    }
  }
  for (const e of events) {
    if (!own(e.id, trips.get(e.tripId))) continue;
    const err = await guard(async () => {
      const isNew = await q.query('insert into trip_events(id, trip_id, kind, occurred_at, received_at, lat, lon, note) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (id) do nothing returning id', [e.id, e.tripId, e.kind, e.occurredAt, now, e.lat, e.lon, e.note]);
      if (isNew.length && e.destination) await moveDestination(e.tripId, e.destination);
    });
    if (err) { reject(e.id, 'NO_GUARDADO', NOT_STORED + err); continue; }
    const [r] = await q.query('select trip_id from trip_events where id = $1', [e.id]);
    if (r!.trip_id === e.tripId) acked.events.push(e.id); else reject(e.id, 'ID_EN_USO', 'Ese identificador ya pertenece a otro evento.');
  }
  for (const f of finishes) if (!doneFinish.has(f.tripId)) await finish(f);

  const touched = [...new Set([...acked.starts, ...acked.finishes, ...ids.filter((i) => trips.get(i)?.driver_id === driverId)])];
  await q.query('update trips set dirty = true, process_retry_at = null where id = any($1::uuid[])', [touched]);
  await q.query('insert into sync_batches(batch_id, user_id, device_id, received_at, counts) values ($1,$2,$3,$4,$5::jsonb) on conflict do nothing',
    [b.batchId, me.id, deviceId, now, JSON.stringify({ starts: acked.starts.length, points: acked.points.length, events: acked.events.length, finishes: acked.finishes.length, rejected: rejected.length })]);

  // Mapa en vivo: un camión por vez, siempre con su viaje en curso.
  const live = await q.query(`select k.id as truck_id, (select a.id from trips a where a.truck_id = k.id and a.status = 'EN_CURSO' and a.conflict_with is null) as active
    from trucks k where k.id in (select truck_id from trips where driver_id = $1 and conflict_with is null and (status = 'EN_CURSO' or id = any($2::uuid[])))`, [driverId, acked.finishes]);
  for (const t of live) {
    // Un punto con fecha futura no puede dejar al camión clavado en el mapa.
    const last = okPoints.filter((p) => p.truckId === t.truck_id && ms(p.deviceTime) <= +now + FUTURE_MS).sort((x, y) => ms(x.deviceTime) - ms(y.deviceTime)).at(-1) ?? null;
    const gps = events.filter((e) => e.tripId === t.active && (e.kind === 'GPS_PERDIDO' || e.kind === 'GPS_RECUPERADO')).sort((x, y) => ms(x.occurredAt) - ms(y.occurredAt)).at(-1);
    const state = gps?.kind === 'GPS_PERDIDO' && (!last || ms(gps.occurredAt) >= ms(last.deviceTime)) ? 'SIN_SENAL' : last ? (last.accuracyM != null && last.accuracyM > settings.tracking.maxAccuracyM ? 'IMPRECISO' : 'OK') : null;
    await updateLive(q, { truckId: t.truck_id, tripId: t.active, phone: { pending: b.pendingAfter }, now, state, last: clearest(okPoints.filter((p) => p.truckId === t.truck_id && ms(p.deviceTime) <= +now + FUTURE_MS), settings.tracking), tracking: settings.tracking });
  }
  const back = (list: string[]) => list.map((i) => original.get(i) ?? i);
  const epoch = (await q.query("select value #>> '{}' as v from app_keys where name = 'epoch'"))[0]?.v as string | undefined;
  const ack: SyncAck = { batchId: b.batchId, serverTime: now.toISOString(), acked: { starts: back([...acked.starts, ...ignored.starts]), points: back([...acked.points, ...ignored.points]), events: back([...acked.events, ...ignored.events]), finishes: back([...acked.finishes, ...ignored.finishes]) }, rejected: rejected.map((r) => ({ ...r, id: original.get(r.id) ?? r.id })), config: settings.tracking, ...(epoch ? { epoch } : {}) };
  return { ack, trucks: live.map((t) => t.truck_id as string) };

  function own(id: string, t: Row | undefined): Row | null {
    // Puede que el inicio todavía no haya llegado: se reintenta, no se descarta.
    if (!t || t.status === 'PROGRAMADO') { reject(id, 'VIAJE_DESCONOCIDO', 'El inicio del viaje todavía no está en el servidor.', true); return null; }
    if (t.driver_id !== driverId) { reject(id, 'VIAJE_AJENO', 'El viaje es de otro conductor.'); return null; }
    return t;
  }
  async function insertPoints(list: Point[]) {
    await q.query(`insert into gps_points(id, trip_id, truck_id, seq, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg, altitude_m, source, battery_pct, online, mocked, phone)
      select id, "tripId", "truckId", seq, lat, lon, "deviceTime", $2, "accuracyM", "speedMps", "headingDeg", "altitudeM", source, "batteryPct", online, mocked, phone
      from jsonb_to_recordset($1::jsonb) as x(id uuid, "tripId" uuid, "truckId" uuid, seq int, lat float8, lon float8, "deviceTime" timestamptz, "accuracyM" float8, "speedMps" float8, "headingDeg" float8, "altitudeM" float8, source text, "batteryPct" float8, online boolean, mocked boolean, phone smallint)
      on conflict (id) do nothing`, [JSON.stringify(list.map((p) => ({ ...p, phone: phone.get(p.tripId!) }))), now]);
  }

  /** Un viaje que ya entró en un pago queda como se liquidó: el aviso se guarda igual entre sus eventos. */
  async function moveDestination(tripId: string, d: NonNullable<z.infer<typeof SEvent>['destination']>) {
    const [was] = await q.query('select destination_place_id, destination_text, destination_lat, destination_lon from trips t where id = $1 and not exists (select 1 from settlement_items i where i.trip_id = t.id)', [tripId]);
    if (!was) return;
    const [place] = d.placeId ? await q.query('select id from places where id = $1', [d.placeId]) : [], spot = !place && d.text && d.lat !== null && d.lon !== null;
    if (!place && !d.text) return;
    await q.query('update trips set destination_place_id = $2, destination_text = $3, destination_lat = $4, destination_lon = $5 where id = $1', [tripId, place?.id ?? null, place ? null : d.text, spot ? d.lat : null, spot ? d.lon : null]);
    await audit(q, me, 'CAMBIAR_DESTINO', 'trips', tripId, { destinationPlaceId: was.destination_place_id, destinationText: was.destination_text, destinationLat: was.destination_lat, destinationLon: was.destination_lon }, { destinationPlaceId: place?.id ?? null, destinationText: place ? null : d.text, destinationLat: spot ? d.lat : null, destinationLon: spot ? d.lon : null });
  }
  async function applyStart(s: Start) {
    if (s.driverId !== driverId) return reject(s.id, 'CONDUCTOR_DISTINTO', 'El viaje es de otro conductor.');
    const [dup] = await q.query('select driver_id, truck_id, status from trips where id = $1', [s.id]);
    if (dup && dup.status !== 'PROGRAMADO') {
      if (dup.driver_id === driverId && dup.truck_id === s.truckId) acked.starts.push(s.id); else reject(s.id, 'ID_EN_USO', 'Ese identificador ya pertenece a otro viaje.');
      return;
    }
    // Asignación vigente al salir, no la de ahora: el teléfono pudo estar días sin conexión.
    // Vale cualquier camión de su proveedor. Si después cambió de empresa, valen también los de la anterior: ese viaje se hizo y no se pierde.
    const [asg] = await q.query(`with own as (select provider_id from drivers where id = $2),
        past as (select nullif(before->>'providerId', '')::uuid as provider_id from audit_log where entity = 'drivers' and entity_id = $2::text)
      select a.provider_id, (a.valid_from <= $3 and (a.valid_to is null or a.valid_to > $3)) and (a.driver_id is not distinct from $2 or a.provider_id in (select provider_id from own)) as vigente from truck_assignments a
      where a.truck_id = $1 and (a.driver_id = $2 or a.provider_id in (select provider_id from own union select provider_id from past)) order by vigente desc, a.valid_from desc limit 1`, [s.truckId, driverId, s.startedAt]);
    if (!asg) return reject(s.id, 'CAMION_NO_AUTORIZADO', 'Ese camión no es del proveedor de este conductor.');
    const reasons: string[] = [];
    if (!asg.vigente) reasons.push('CAMION_NO_ASIGNADO_AL_SALIR');
    if (ms(s.startedAt) > +now + FUTURE_MS) reasons.push('RELOJ_DEL_TELEFONO_ADELANTADO');
    const [truck] = await q.query('select odometer_ref_km, plate from trucks where id = $1 for no key update', [s.truckId]);
    if (truck!.odometer_ref_km != null && s.odometerStartKm != null && s.odometerStartKm < Number(truck!.odometer_ref_km)) reasons.push('ODOMETRO_MENOR_AL_DE_REFERENCIA');
    await freeDemo(q, s.truckId);
    const other = await activeOther(q, s.id, s.truckId, driverId);
    if (other) reasons.push('VIAJE_SIMULTANEO');
    // La ubicación acompaña al texto: un lugar de ALAS ya tiene la suya.
    const spot = !s.destinationPlaceId && !!s.destinationText && s.destinationLat != null && s.destinationLon != null;
    // Sin origen elegido, sale de donde está: el lugar de ALAS que lo contiene, si hay.
    const origin = !s.originPlaceId && !s.originText && s.startLat != null && s.startLon != null ? await placeAt(q, { lat: s.startLat, lon: s.startLon }) : null;
    const vals = [s.id, asg.provider_id, s.truckId, driverId, s.originPlaceId ?? origin?.id ?? null, s.destinationPlaceId, s.originText, s.destinationText, s.startedAt, s.startLat, s.startLon, s.odometerStartKm, other?.id ?? null, JSON.stringify(reasons), now, spot ? s.destinationLat : null, spot ? s.destinationLon : null];
    const planned = s.plannedTripId ? (await q.query(`select id from trips where id = $1 and status = 'PROGRAMADO' and driver_id = $2 and truck_id = $3 for update`, [s.plannedTripId, driverId, s.truckId]))[0] : null;
    if (!planned && dup) return reject(s.id, 'ID_EN_USO', 'El viaje programado es de otro conductor o camión.');
    // El viaje programado pasa a ser este mismo viaje y conserva su código.
    if (planned) await q.query(`update trips set id = $1, status = 'EN_CURSO', provider_id = $2, truck_id = $3, driver_id = $4, origin_place_id = coalesce((select id from places where id = $5), origin_place_id), destination_place_id = coalesce((select id from places where id = $6), case when $8::text is null then destination_place_id end),
      origin_text = coalesce($7, origin_text), destination_text = coalesce($8, destination_text), destination_lat = case when $8::text is null then destination_lat else $16::float8 end, destination_lon = case when $8::text is null then destination_lon else $17::float8 end, started_at = $9, start_lat = $10, start_lon = $11, odometer_start_km = $12, conflict_with = $13, review_reasons = $14::jsonb, received_at = $15, dirty = true
      where id = $18`, [...vals, planned.id]);
    else await q.query(`insert into trips(id, status, provider_id, truck_id, driver_id, origin_place_id, destination_place_id, origin_text, destination_text, started_at, start_lat, start_lon, odometer_start_km, conflict_with, review_reasons, received_at, destination_lat, destination_lon, dirty)
      values ($1,'EN_CURSO',$2,$3,$4,(select id from places where id=$5),(select id from places where id=$6),$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,true)`, vals);
    if (other) await raiseAlert(q, { kind: 'CONFLICTO_VIAJE', tripId: s.id, truckId: s.truckId, providerId: asg.provider_id, detail: `${truck!.plate}: viaje iniciado con ${other.code} todavía en curso.`, key: `conflicto:${s.id}` }, now);
    await audit(q, me, 'INICIAR_VIAJE', 'trips', s.id, null, { startedAt: s.startedAt, odometerStartKm: s.odometerStartKm, reasons });
    acked.starts.push(s.id);
  }

  /**
   * La oficina cerró el viaje y después apareció el teléfono: su cierre es el dato original y reemplaza al de la oficina.
   * Si una persona ya decidió los km o aprobó, no se cambia nada y el dato queda en la auditoría.
   */
  async function lateFinish(f: Finish, t: Row) {
    const use = ['FINALIZADO', 'EN_REVISION'].includes(t.status) && t.recognized_source !== 'AJUSTE' && ms(f.finishedAt) >= +t.started_at;
    if (use) await q.query('update trips set finished_at = $2, odometer_end_km = $3, notes = $4, last_seq = $5, review_reasons = case when $6 then review_reasons || \'["FECHA_DE_FIN_FUTURA"]\'::jsonb else review_reasons end where id = $1', [f.tripId, f.finishedAt, f.odometerEndKm, f.notes, f.lastSeq, ms(f.finishedAt) > +now + FUTURE_MS]);
    const [seen] = use ? [] : await q.query(`select 1 from audit_log where entity = 'trips' and entity_id = $1 and action = 'CIERRE_TARDIO_NO_APLICADO' limit 1`, [f.tripId]);
    if (!seen) await audit(q, me, use ? 'CIERRE_TARDIO_DEL_TELEFONO' : 'CIERRE_TARDIO_NO_APLICADO', 'trips', f.tripId, { finishedAt: t.finished_at, odometerEndKm: t.odometer_end_km }, { finishedAt: f.finishedAt, odometerEndKm: f.odometerEndKm, notes: f.notes, lastSeq: f.lastSeq });
    acked.finishes.push(f.tripId);
    if (use) await releaseConflicts(q, f.tripId, new Date(f.finishedAt), now);
  }
  async function applyFinish(f: Finish) {
    const [t] = await q.query('select id, truck_id, driver_id, status, started_at, finished_at, odometer_end_km::text, notes, closed_by, last_seq, recognized_source from trips where id = $1 for update', [f.tripId]);
    if (!own(f.tripId, t) || !t) return;
    if (t.finished_at) {
      // La base guarda el odómetro con un decimal: se compara con esa precisión.
      if (t.closed_by && t.last_seq == null) await lateFinish(f, t);
      else if (+t.finished_at === ms(f.finishedAt) && (f.odometerEndKm == null || t.odometer_end_km == null ? f.odometerEndKm == t.odometer_end_km : Math.abs(Number(t.odometer_end_km) - f.odometerEndKm) < 0.0501)) acked.finishes.push(f.tripId);
      else reject(f.tripId, 'YA_FINALIZADO', 'El viaje ya estaba finalizado con otros datos.');
      return;
    }
    if (t.status !== 'EN_CURSO') return reject(f.tripId, 'ESTADO', `El viaje está ${t.status}.`);
    if (ms(f.finishedAt) < +t.started_at) return reject(f.tripId, 'FIN_ANTES_DEL_INICIO', 'La hora de fin es anterior a la de salida.');
    const future = ms(f.finishedAt) > +now + FUTURE_MS;
    await q.query(`update trips set status = 'FINALIZADO', finished_at = $2, odometer_end_km = $3, notes = $4, last_seq = $5, review_reasons = case when $6 then review_reasons || '["FECHA_DE_FIN_FUTURA"]'::jsonb else review_reasons end where id = $1`, [f.tripId, f.finishedAt, f.odometerEndKm, f.notes, f.lastSeq, future]);
    await audit(q, me, 'FINALIZAR_VIAJE', 'trips', f.tripId, null, { finishedAt: f.finishedAt, odometerEndKm: f.odometerEndKm });
    acked.finishes.push(f.tripId);
    await releaseConflicts(q, f.tripId, new Date(f.finishedAt), now);
  }
}

/** La última posición clara. Una imprecisa (torre de celular, Wi-Fi) puede caer a cuadras: solo vale si no hay otra reciente. */
export function clearest<P extends Last>(points: readonly P[], cfg: Pick<TrackingConfig, 'maxAccuracyM' | 'gapS'>): P | null {
  const by = [...points].sort((x, y) => ms(y.deviceTime) - ms(x.deviceTime)), last = by[0] ?? null;
  return last && (by.find((p) => (p.accuracyM ?? 0) <= cfg.maxAccuracyM && ms(last.deviceTime) - ms(p.deviceTime) <= cfg.gapS * 1000) ?? last);
}
type Last = { lat: number; lon: number; speedMps: number | null; headingDeg: number | null; accuracyM: number | null; batteryPct: number | null; deviceTime: string };
/**
 * La posición solo avanza: puntos viejos que llegan tarde no mueven el camión hacia atrás en el mapa.
 * `phone` null = dato del rastreador: no cuenta como comunicación del teléfono, que puede tener el recorrido sin enviar.
 */
export async function updateLive(q: Q, u: { truckId: string; tripId: string | null; phone: { pending: number } | null; now: Date; state: string | null; last: Last | null; tracking?: Pick<TrackingConfig, 'maxAccuracyM' | 'gapS'> }) {
  await q.query('insert into truck_live(truck_id) values ($1) on conflict do nothing', [u.truckId]);
  await q.query('update truck_live set trip_id = $2 where truck_id = $1', [u.truckId, u.tripId]);
  if (u.phone) await q.query('update truck_live set last_contact = greatest(last_contact, $2), pending_count = $3 where truck_id = $1', [u.truckId, u.now, u.phone.pending]);
  if (u.last && ms(u.last.deviceTime) <= +u.now + FUTURE_MS) await q.query(`update truck_live set lat=$2, lon=$3, speed_mps=$4, heading_deg=$5, accuracy_m=$6, battery_pct=coalesce($7, battery_pct), gps_time=$8 where truck_id=$1 and (gps_time is null or gps_time <= $8)
    and not (coalesce($6::float8, 0) > $9 and lat is not null and coalesce(accuracy_m, 0) <= $9 and gps_time > $8::timestamptz - make_interval(secs => $10))`,
    [u.truckId, u.last.lat, u.last.lon, u.last.speedMps, u.last.headingDeg, u.last.accuracyM, u.last.batteryPct, u.last.deviceTime, u.tracking?.maxAccuracyM ?? 1e9, u.tracking?.gapS ?? 0]);
  if (u.state) await q.query('update truck_live set gps_state = $2 where truck_id = $1', [u.truckId, u.state]);
}
