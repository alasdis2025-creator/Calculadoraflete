import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Ctx } from './context.ts';
import { loadSettings } from './context.ts';
import { updateLive } from './sync.ts';

/** Traccar decodifica el protocolo de cada fabricante y reenvía la posición (forward.type=json). */
const Body = z.object({
  position: z.object({ id: z.number(), fixTime: z.iso.datetime({ offset: true }), valid: z.boolean().optional(), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), altitude: z.number().nullish(), speed: z.number().nullish(), course: z.number().nullish(), accuracy: z.number().nullish(), attributes: z.record(z.string(), z.unknown()).nullish() }),
  device: z.object({ uniqueId: z.string().min(1).max(64) }),
});
const uuidFrom = (s: string) => { const h = createHash('sha256').update(s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export async function ingestTraccar(ctx: Ctx, body: unknown) {
  const { position: p, device } = Body.parse(body), now = ctx.now();
  const out = await ctx.db.tx(async (q) => {
    const [d] = await q.query('select id, truck_id from devices where imei = $1 and active', [device.uniqueId]);
    if (!d?.truck_id) return { stored: false, reason: 'RASTREADOR_NO_REGISTRADO' };
    await q.query('update devices set last_contact = $2 where id = $1', [d.id, now]);
    // Solo se registra dentro de un viaje autorizado; fuera de eso no se guarda recorrido.
    const [t] = await q.query(`select id, status from trips where truck_id = $1 and conflict_with is null and status <> 'ANULADO' and started_at <= $2 and (finished_at is null or finished_at >= $2) order by started_at desc limit 1`, [d.truck_id, p.fixTime]);
    if (!t) return { stored: false, reason: 'SIN_VIAJE' };
    if (p.valid === false) { if (t.status === 'EN_CURSO') await updateLive(q, { truckId: d.truck_id, tripId: t.id, phone: null, now, state: 'SIN_SENAL', last: null }); return { stored: false, reason: 'SIN_FIJACION_GPS', truckId: d.truck_id }; }
    const batt = p.attributes?.batteryLevel, acc = p.accuracy || null, speed = p.speed == null ? null : p.speed * 0.514444; // Traccar informa nudos; precisión 0 = desconocida
    await q.query(`insert into gps_points(id, trip_id, truck_id, seq, lat, lon, device_time, received_at, accuracy_m, speed_mps, heading_deg, altitude_m, source, battery_pct, online, mocked)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'DISPOSITIVO',$13,true,false) on conflict (id) do nothing`,
      [uuidFrom(`${device.uniqueId}:${p.fixTime}:${p.latitude}:${p.longitude}`), t.id, d.truck_id, Math.floor(+new Date(p.fixTime) / 1000), p.latitude, p.longitude, p.fixTime, now, acc, speed, p.course ?? null, p.altitude ?? null, typeof batt === 'number' ? batt : null]);
    await q.query('update trips set dirty = true where id = $1', [t.id]);
    // Con teléfono en el mismo viaje, el rastreador no pisa sus pendientes ni su última comunicación.
    // Una posición atrasada de un viaje ya cerrado se guarda, pero no mueve el mapa.
    const { tracking } = await loadSettings(q);
    if (t.status === 'EN_CURSO') await updateLive(q, { truckId: d.truck_id, tripId: t.id, phone: null, now, state: acc && acc > tracking.maxAccuracyM ? 'IMPRECISO' : 'OK', last: { lat: p.latitude, lon: p.longitude, speedMps: speed, headingDeg: p.course ?? null, accuracyM: acc, batteryPct: typeof batt === 'number' ? batt : null, deviceTime: p.fixTime }, tracking });
    return { stored: true, truckId: d.truck_id };
  });
  if (out.truckId) ctx.emitTruck(out.truckId);
  return { stored: out.stored, reason: out.reason ?? null };
}
