import { detectStops, processTrack } from '@alas/core/gps';
import { validateDistance } from '@alas/core/settlement';
import type { GpsPoint, Geofence, TrackResult } from '@alas/core/types';
import type { RouteGeometry } from '@alas/routing';
import type { Q } from './db.ts';
import { loadSettings, raiseAlert } from './context.ts';
import type { Ctx, Settings } from './context.ts';
import { keepVerdicts, onePhone, readPoints } from './points.ts';
import type { Packed } from './points.ts';
import { rememberTrail } from './trails.ts';

export interface Measured { source: 'APP' | 'DISPOSITIVO'; points: GpsPoint[]; result: TrackResult; /** Veredicto que ya tenía guardado cada punto. */ stored: Map<string, string | null>; /** Tiempo en que dos teléfonos registraron a la vez. */ overlapS: number; }
/** Teléfono y rastreador se miden por separado y se usa el de mejor cobertura: mezclarlos sumaría dos veces el mismo camino. */
export async function measureTrip(q: Q, db: object, tripId: string, s: Settings): Promise<Measured | null> {
  // Medir muchos viajes seguidos no puede tener al servidor sin responder: entre uno y otro pasan los pedidos que esperan.
  await new Promise((r) => setImmediate(r));
  const t = await readPoints(q, db, tripId);
  if (!t?.rows.length) return null;
  // El rastreador sigue informando después de que el conductor finaliza, y el teléfono después de un cierre de oficina: se mide solo lo ocurrido durante el viaje.
  const from = +(t.startedAt ?? 0), to = t.finishedAt ? +t.finishedAt : Infinity;
  const during = t.rows.filter((p) => (p[8] === 'DISPOSITIVO' ? p[4] >= from && p[4] <= to : !t.office || p[4] <= to));
  const phones = onePhone(during.filter((p) => p[8] !== 'DISPOSITIVO'), s.tracking.gapS), stored: Measured['stored'] = new Map(during.map((p) => [p[0], p[9]]));
  const point = ([id, seq, lat, lon, ms, accuracyM, speedMps, mocked, source]: Packed): GpsPoint => ({ id, tripId, truckId: t.truckId, seq, lat, lon, deviceTime: new Date(ms).toISOString(), accuracyM, speedMps, headingDeg: null, altitudeM: null, source, batteryPct: null, online: null, mocked });
  const groups = [{ source: 'APP' as const, overlapS: phones.overlapS, points: phones.rows.map(point) }, { source: 'DISPOSITIVO' as const, overlapS: 0, points: during.filter((p) => p[8] === 'DISPOSITIVO').map(point) }].filter((g) => g.points.length);
  const span = (g: { points: GpsPoint[] }) => +new Date(g.points.at(-1)!.deviceTime) - +new Date(g.points[0]!.deviceTime);
  const m = groups.map((g) => ({ ...g, stored, result: processTrack(g.points, s.tracking) }));
  return m.sort((a, z) => z.result.coverage * span(z) - a.result.coverage * span(a))[0] ?? null;
}

/** Recalcula los viajes con datos nuevos. Se puede repetir sin cambiar el resultado. `everyS`: pausa mínima entre dos recálculos de un viaje en curso; al terminar no espera. */
export async function processDirty(ctx: Ctx, limit = 50, everyS = 0): Promise<number> {
  const ids = await ctx.db.query<{ id: string }>('select id from trips where dirty and (process_retry_at is null or process_retry_at <= $2) and (status <> \'EN_CURSO\' or processed_at is null or processed_at <= $3) order by processed_at nulls first, received_at limit $1', [limit, ctx.now(), new Date(+ctx.now() - everyS * 1000)]);
  for (const { id } of ids) try {
    const truck = await processTrip(ctx, id); if (truck) ctx.emitTruck(truck);
  } catch (e) {
    // Sigue marcado como pendiente (no se puede aprobar) y se reintenta en 5 minutos.
    console.error('[procesar] viaje', id, e);
    await ctx.db.query('update trips set process_error = $2, process_retry_at = $3 where id = $1', [id, String((e as Error).message).slice(0, 500), new Date(+ctx.now() + 5 * 60_000)]);
  }
  return ids.length;
}

/** Sin odómetro, la señal se mide contra el viaje entero: salir o llegar sin GPS también es recorrido que falta. */
export function wholeCoverage(m: Measured, from: Date, to: Date, gapS: number): number {
  const total = (+to - +from) / 1000, edge = (s: number) => (s > gapS ? s : 0);
  if (!(total > 0)) return m.result.coverage;
  const lost = edge((Date.parse(m.points[0]!.deviceTime) - +from) / 1000) + edge((+to - Date.parse(m.points.at(-1)!.deviceTime)) / 1000);
  return m.result.coverage * Math.max(0, 1 - lost / total);
}

export async function processTrip(ctx: Ctx, tripId: string): Promise<string | null> {
  let verdicts: { id: string; verdict: string }[] = [];
  const truck = await ctx.db.tx(async (q) => {
    const [t] = await q.query('select t.*, r.planned_m, md5(r.geometry::text) as geometry_id from trips t left join routes r on r.id = t.route_id where t.id = $1 for update of t', [tripId]);
    if (!t) return null;
    const now = ctx.now(), s = await loadSettings(q);
    const done = t.finished_at != null;
    const m = await measureTrip(q, ctx.db, tripId, s);
    rememberTrail(ctx, tripId, t.status === 'EN_CURSO' ? m : null, s.tracking);
    // Solo los que cambiaron: en un viaje largo son los recién llegados y poco más.
    const changed = m?.result.verdicts.filter((v) => m.stored.get(v.id) !== v.verdict) ?? [];
    verdicts = changed;
    if (changed.length) await q.query(`update gps_points p set verdict = x.verdict from jsonb_to_recordset($1::jsonb) as x(id uuid, verdict text) where p.id = x.id and p.verdict is distinct from x.verdict`, [JSON.stringify(changed)]);
    if (['APROBADO', 'LIQUIDADO', 'ANULADO'].includes(t.status)) { // el punto tardío queda guardado; el viaje cerrado no se recalcula
      await q.query('update trips set dirty = false where id = $1', [tripId]);
      return t.truck_id;
    }
    const fences: Geofence[] = (await q.query('select id, name, kind, lat, lon, radius_m from places where active or id = $1', [t.destination_place_id]))
      .map((p) => ({ id: p.id, name: p.name, kind: p.kind, lat: p.lat, lon: p.lon, radiusM: p.radius_m, isDestination: p.id === t.destination_place_id }));
    const stops = m ? detectStops(m.points, fences, s.tracking, done ? null : now.toISOString()) : [];
    await saveStops(q, tripId, stops);

    const gpsM = Math.round(m?.result.distanceM ?? 0), useOdometer = s.validation.useOdometer, coverage = !m ? null : done && !useOdometer ? wholeCoverage(m, t.started_at, t.finished_at, s.tracking.gapS) : m.result.coverage;
    const reasons: string[] = (t.review_reasons as string[]).filter((r) => ['CAMION_NO_ASIGNADO_AL_SALIR', 'RELOJ_DEL_TELEFONO_ADELANTADO', 'VIAJE_SIMULTANEO', 'FECHA_DE_FIN_FUTURA', ...(useOdometer ? ['ODOMETRO_MENOR_AL_DE_REFERENCIA'] : [])].includes(r));
    // Sin el cierre del teléfono no se sabe si falta recorrido: los km los decide una persona.
    const office = t.closed_by != null && t.last_seq == null;
    if (office) reasons.push('CERRADO_DESDE_LA_OFICINA');
    // Los km salen de uno solo, pero alguien tiene que mirar cuál iba en el camión.
    const twoPhones = done && (m?.overlapS ?? 0) > s.tracking.gapS;
    if (twoPhones) reasons.push('DOS_TELEFONOS');
    let status = t.status, recognized = t.recognized_m, validation = t.validation;
    if (done) {
      const mocked = m?.points.filter((p) => p.mocked).length ?? 0;
      const v = validateDistance({ odometerStartKm: t.odometer_start_km == null ? null : Number(t.odometer_start_km), odometerEndKm: t.odometer_end_km == null ? null : Number(t.odometer_end_km), gpsM, coverage: coverage ?? 0, validPoints: m?.result.validPoints ?? 0, unmeasuredM: m?.result.gaps.reduce((n, g) => n + g.straightM, 0) ?? 0, mockedPoints: mocked, routeM: t.planned_m }, s.validation);
      validation = v;
      reasons.push(...v.issues.filter((i) => i.severity === 'REVISION').map((i) => i.code));
      const [c] = await q.query(`select count(distinct seq)::int as n from gps_points where trip_id = $1 and source <> 'DISPOSITIVO' and seq between 1 and $2`, [tripId, t.last_seq ?? 0]);
      const missing = Math.max(0, (t.last_seq ?? 0) - c!.n);
      if (missing) reasons.push('FALTAN_PUNTOS_POR_SINCRONIZAR');
      // El reloj del teléfono fija la hora de salida, y con ella la tarifa. La hora del GPS la confirma.
      const ok = new Set(m?.result.verdicts.filter((x) => x.verdict === 'OK').map((x) => x.id)), first = m?.points.find((p) => ok.has(p.id));
      if (first && Math.abs(+new Date(first.deviceTime) - +t.started_at) > 30 * 60_000) reasons.push('HORA_DE_SALIDA_NO_COINCIDE_CON_GPS');
      const overlap = await q.query(`select id, review_reasons ? 'SE_SUPERPONE_CON_OTRO_VIAJE' as known, status from trips where id <> $1 and not demo and (truck_id = $2 or driver_id = $3) and status not in ('PROGRAMADO','ANULADO')
        and started_at < $5 and coalesce(finished_at, 'infinity') > $4`, [tripId, t.truck_id, t.driver_id, t.started_at, t.finished_at]);
      if (overlap.length) {
        reasons.push('SE_SUPERPONE_CON_OTRO_VIAJE');
        await q.query(`update trips set dirty = true where id = any($1::uuid[])`, [overlap.filter((o) => !o.known && ['FINALIZADO', 'EN_REVISION'].includes(o.status)).map((o) => o.id)]);
      }
      const [prev] = await q.query(`select odometer_end_km from trips where truck_id = $1 and id <> $2 and status not in ('PROGRAMADO','ANULADO') and finished_at <= $3 and odometer_end_km is not null order by finished_at desc limit 1`, [t.truck_id, tripId, t.started_at]);
      if (useOdometer && prev && t.odometer_start_km != null && Number(prev.odometer_end_km) > Number(t.odometer_start_km)) reasons.push('ODOMETRO_MENOR_AL_DE_REFERENCIA');
      if (t.recognized_source !== 'AJUSTE') {
        recognized = v.needsReview || missing || office || twoPhones ? null : v.suggestedM;
        status = reasons.length || recognized == null ? 'EN_REVISION' : 'FINALIZADO';
      }
      const km = v.issues.filter((i) => i.severity === 'REVISION');
      // Medido de nuevo, el aviso dice lo de ahora o se cierra.
      if (km.length) await q.query('update alerts set detail = $2 where dedupe_key = $1 and resolved_at is null', [`km:${tripId}`, km.map((i) => i.detail).join('. ').slice(0, 500)]);
      else await q.query('update alerts set resolved_at = $2, resolution = $3 where dedupe_key = $1 and resolved_at is null', [`km:${tripId}`, now, 'Los km se midieron de nuevo.']);
      if (km.length && !missing) await raiseAlert(q, { kind: 'KM_INCONSISTENTE', tripId, truckId: t.truck_id, providerId: t.provider_id, detail: km.map((i) => i.detail).join('. ').slice(0, 500), key: `km:${tripId}` }, now);
    }
    await q.query(`update trips set dirty = false, process_error = null, process_retry_at = null, processed_at = $10, status = $2, gps_m = $3, coverage = $4, route_m = $5, recognized_m = $6::int, recognized_source = case when $6::int is null then recognized_source else coalesce(recognized_source, 'SUGERIDO') end,
      gps_source = $7, review_reasons = $8::jsonb, validation = $9::jsonb where id = $1`, [tripId, status, gpsM, coverage, t.planned_m, recognized, m?.source ?? null, JSON.stringify([...new Set(reasons)]), validation == null ? null : JSON.stringify(validation), now]);

    for (const st of stops.filter((x) => x.alert)) await raiseAlert(q, { kind: 'PARADA_PROLONGADA', tripId, truckId: t.truck_id, providerId: t.provider_id, detail: `${Math.round(st.durationS / 60)} min fuera de un lugar conocido`, key: `parada:${tripId}:${st.startedAt}` }, now);
    if (!done && m && t.geometry_id) await checkDeviation(q, t, m, s, now);
    return t.truck_id as string;
  });
  keepVerdicts(ctx.db, tripId, verdicts);
  return truck;
}

async function saveStops(q: Q, tripId: string, stops: ReturnType<typeof detectStops>) {
  const old = await q.query('select * from stops where trip_id = $1 order by started_at', [tripId]), used = new Set<string>();
  const plan = stops.map((s) => {
    // Con datos tardíos el inicio puede correrse o dos paradas unirse: se reconocen por superposición y sus observaciones se juntan.
    const from = +new Date(s.startedAt), to = from + s.durationS * 1000;
    const same = old.filter((o) => !used.has(o.id) && +o.started_at <= to && +o.started_at + o.duration_s * 1000 >= from);
    same.forEach((o) => used.add(o.id));
    const join = (k: string) => same.map((o) => o[k]).filter(Boolean).join(' · ') || null;
    const o = same.length === 1 ? same[0]! : null;
    const equal = o != null && o.lat === s.lat && o.lon === s.lon && +o.started_at === from && (o.ended_at ? +o.ended_at : null) === (s.endedAt ? +new Date(s.endedAt) : null) && o.duration_s === Math.round(s.durationS) && o.kind === s.kind && o.place_id === s.geofenceId && o.alert === s.alert;
    return { equal, id: same[0]?.id as string | undefined, driver: join('driver_note'), operator: join('operator_note'), vals: [s.lat, s.lon, s.startedAt, s.endedAt, Math.round(s.durationS), s.kind, s.geofenceId, s.alert] };
  });
  const keep = new Set(plan.map((x) => x.id));
  // Una parada que ya no se detecta se borra, salvo que alguien la haya comentado.
  const gone = old.filter((o) => !keep.has(o.id) && (used.has(o.id) || (!o.driver_note && !o.operator_note))).map((o) => o.id);
  if (gone.length) await q.query('delete from stops where id = any($1::uuid[])', [gone]);
  // Las paradas ya cerradas casi nunca cambian: no se reescriben.
  const moved = plan.filter((x) => !x.equal), ids = moved.map((x) => x.id).filter(Boolean);
  // Se apartan los inicios antes de reescribirlos: el nuevo de una puede ser el viejo de otra.
  if (ids.length) await q.query(`update stops set started_at = started_at - interval '1000 years' where id = any($1::uuid[])`, [ids]);
  for (const x of moved) {
    if (x.id) await q.query('update stops set lat=$2, lon=$3, started_at=$4, ended_at=$5, duration_s=$6, kind=$7, place_id=$8, alert=$9, driver_note=$10, operator_note=$11 where id=$1', [x.id, ...x.vals, x.driver, x.operator]);
    else await q.query('insert into stops(trip_id, lat, lon, started_at, ended_at, duration_s, kind, place_id, alert) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (trip_id, started_at) do nothing', [tripId, ...x.vals]);
  }
}

/** Distancia de un punto a una polilínea [lon,lat][], en metros, sobre plano local. */
export function distToLineM(p: { lat: number; lon: number }, line: [number, number][]): number {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180), ky = 110_574;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1]![0] - p.lon) * kx, ay = (line[i - 1]![1] - p.lat) * ky, bx = (line[i]![0] - p.lon) * kx, by = (line[i]![1] - p.lat) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, k = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + k * dx, ay + k * dy));
  }
  return best;
}
/** El trazado de una ruta son miles de puntos y casi nunca cambia: se lee una vez. */
const shapes = new Map<string, RouteGeometry>();
async function shapeOf(q: Q, t: any): Promise<RouteGeometry> {
  let g = shapes.get(t.geometry_id);
  if (!g) { if (shapes.size > 200) shapes.clear(); g = (await q.query('select geometry from routes where id = $1', [t.route_id]))[0]!.geometry as RouteGeometry; shapes.set(t.geometry_id, g); }
  return g;
}
async function checkDeviation(q: Q, t: any, m: Measured, s: Settings, now: Date) {
  const g = await shapeOf(q, t), lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  if (!lines.length) return;
  const ok = new Set(m.result.verdicts.filter((v) => v.verdict === 'OK').map((v) => v.id));
  const last = m.points.filter((p) => ok.has(p.id)).slice(-5);
  if (last.length < 5 || !last.every((p) => Math.min(...lines.map((l) => distToLineM(p, l))) > s.alerts.routeDeviationM)) return;
  // Una alerta por tramo de desvío: la clave cambia cada 10 km de recorrido.
  await raiseAlert(q, { kind: 'DESVIO_RUTA', tripId: t.id, truckId: t.truck_id, providerId: t.provider_id, detail: `A más de ${s.alerts.routeDeviationM} m de la ruta`, key: `desvio:${t.id}:${Math.floor(m.result.distanceM / 10_000)}` }, now);
}

/** Alertas que dependen del paso del tiempo, no de que llegue un dato. GPS e internet se evalúan por separado. */
export async function evaluateAlerts(ctx: Ctx) {
  const now = ctx.now(), { alerts: a } = await loadSettings(ctx.db);
  const ago = (min: number) => new Date(+now - min * 60_000);
  const rows = await ctx.db.query(`select t.id, t.code, t.truck_id, t.provider_id, t.started_at, l.last_contact, l.gps_time,
      (select row_to_json(s) from (select kind, started_at from stops where trip_id = t.id and ended_at is null order by started_at desc limit 1) s) as open_stop,
      (select row_to_json(e) from (select kind, note, occurred_at from trip_events where trip_id = t.id and kind in ('GPS_PERDIDO','GPS_RECUPERADO','PERMISO_REVOCADO') order by occurred_at desc limit 1) e) as gps_event
    from trips t left join truck_live l on l.truck_id = t.truck_id and l.trip_id = t.id where t.status = 'EN_CURSO'`);
  for (const t of rows) {
    const raise = (kind: string, detail: string, key: string) => raiseAlert(ctx.db, { kind, tripId: t.id, truckId: t.truck_id, providerId: t.provider_id, detail, key: `${kind}:${t.id}:${key}` }, now);
    const contact: Date | null = t.last_contact && new Date(Math.max(+t.last_contact, +t.started_at)), gps: Date | null = t.gps_time && +t.gps_time > +t.started_at - 5 * 60_000 ? t.gps_time : null, since = gps?.toISOString() ?? 'nunca';
    // Lo que dijo el propio teléfono no espera: se sabe el motivo y todavía sigue así.
    const said = t.gps_event && (!gps || Date.parse(t.gps_event.occurred_at) >= +gps) ? t.gps_event : null, why = said?.kind === 'PERMISO_REVOCADO' ? 'Ubicación sin permiso en el teléfono' : said?.kind === 'GPS_PERDIDO' && /apagada/.test(said.note ?? '') ? 'GPS apagado en el teléfono' : null;
    if (why) await raise('PERDIDA_GPS', why, since);
    else if (!gps) { if (t.started_at < ago(a.gpsLostMin)) await raise('PERDIDA_GPS', 'Ningún teléfono manda la ubicación', since); }
    else if (contact && contact < ago(a.syncLateMin)) await raise('SIN_SINCRONIZAR', `Sin comunicación hace más de ${a.syncLateMin} min`, contact.toISOString());
    else if (contact && +contact - +gps > a.gpsLostMin * 60_000) await raise('PERDIDA_GPS', `Con internet, sin GPS hace más de ${a.gpsLostMin} min`, since);
    if (t.started_at < ago(a.maxTripHours * 60)) await raise('VIAJE_PROLONGADO', `Más de ${a.maxTripHours} h en viaje`, 'max');
    if (t.open_stop) {
      const since = new Date(t.open_stop.started_at);
      if (t.open_stop.kind === 'EN_DESTINO' && since < ago(a.finishPendingHours * 60)) await raise('FINALIZACION_PENDIENTE', 'Llegó a destino, sin finalizar', since.toISOString());
      else if (since < ago(a.noMovementHours * 60)) await raise('SIN_MOVIMIENTO', `Quieto hace más de ${a.noMovementHours} h`, since.toISOString());
    }
  }
}

/** Retención: solo si un administrador la configuró, y solo puntos de viajes cerrados. Los totales y paradas se conservan. */
export async function purgeOldPoints(ctx: Ctx): Promise<number> {
  const { retention } = await loadSettings(ctx.db);
  if (!retention.gpsDays) return 0;
  const before = new Date(+ctx.now() - retention.gpsDays * 86_400_000);
  // Constancia de cada envío de la app: nadie la lee y crece tanto como los puntos.
  await ctx.db.query('delete from sync_batches where received_at < $1', [before]);
  const r = await ctx.db.query(`delete from gps_points p using trips t where t.id = p.trip_id and t.status in ('LIQUIDADO','ANULADO') and p.device_time < $1 returning 1`, [before]);
  return r.length;
}
