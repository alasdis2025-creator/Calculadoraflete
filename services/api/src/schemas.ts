import { z } from 'zod';
export const uuid = z.uuid();
/** Siempre en minúsculas, como los devuelve PostgreSQL: así se comparan bien. */
const uid = uuid.transform((v) => v.toLowerCase());
/** Se normaliza a UTC. Un año absurdo se rechaza en vez de romper el lote. */
const time = z.iso.datetime({ offset: true }).refine((v) => { const y = new Date(v).getUTCFullYear(); return y >= 2000 && y < 2100; }, 'Fecha fuera de rango').transform((v) => new Date(v).toISOString());
/** PostgreSQL no admite el carácter nulo en un texto. */
const note = (n: number) => z.string().max(n).nullable().transform((v) => v?.replaceAll('\0', '') ?? null);
const INT = 2_147_483_647;
const lat = z.number().min(-90).max(90), lon = z.number().min(-180).max(180);
const num = z.number().nullable();
export const odo = z.number().min(0).max(9_999_999);
export const SPoint = z.object({
  id: uid, tripId: uid.nullable(), truckId: uid, seq: z.int().min(0).max(INT), lat, lon, deviceTime: time,
  accuracyM: num, speedMps: num, headingDeg: num, altitudeM: num, source: z.enum(['APP_ANDROID', 'APP_IOS']),
  batteryPct: num, online: z.boolean().nullable(), mocked: z.boolean().nullable(),
});
export const SStart = z.object({
  id: uid, truckId: uid, driverId: uid, plannedTripId: uid.nullable(), startedAt: time, odometerStartKm: odo.nullable(),
  originPlaceId: uid.nullable(), destinationPlaceId: uid.nullable(), originText: note(200), destinationText: note(200),
  startLat: lat.nullable(), startLon: lon.nullable(), destinationLat: lat.nullish(), destinationLon: lon.nullish(),
});
export const SFinish = z.object({ tripId: uid, finishedAt: time, odometerEndKm: odo.nullable(), notes: note(2000), lastSeq: z.int().min(0).max(INT) });
export const SEvent = z.object({
  id: uid, tripId: uid, kind: z.enum(['INCIDENCIA', 'OBSERVACION', 'GPS_PERDIDO', 'GPS_RECUPERADO', 'RED_PERDIDA', 'RED_RECUPERADA', 'APP_REINICIADA', 'PERMISO_REVOCADO']),
  occurredAt: time, lat: lat.nullable(), lon: lon.nullable(), note: note(2000),
  /** Nuevo destino del viaje. */ destination: z.object({ placeId: uid.nullable(), text: note(200), lat: lat.nullable(), lon: lon.nullable() }).nullish(),
});
/** Los ítems se validan de a uno en sync.ts: uno malo no frena al resto del lote. */
export const SBatch = z.object({
  batchId: uid, deviceId: z.string().min(1).max(200), sentAt: time, pendingAfter: z.number().min(0).transform((v) => Math.min(INT, Math.floor(v))),
  starts: z.array(z.unknown()).max(20), points: z.array(z.unknown()).max(500), events: z.array(z.unknown()).max(200), finishes: z.array(z.unknown()).max(20),
});
