/** Contratos compartidos por API, web y móvil. Lo mantiene el arquitecto: los módulos lo importan, no lo editan. */
export type Uuid = string;
/** ISO-8601 en UTC. */
export type IsoTime = string;

// ───────── GPS ─────────
export type LocationSource = 'APP_ANDROID' | 'APP_IOS' | 'WEB' | 'DISPOSITIVO';
export interface GpsPoint {
  id: Uuid;
  tripId: Uuid | null;
  truckId: Uuid;
  /** Orden de captura dentro del viaje en el dispositivo; desempata relojes iguales. */
  seq: number;
  lat: number;
  lon: number;
  deviceTime: IsoTime;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  source: LocationSource;
  batteryPct: number | null;
  /** Conexión a internet al capturar. Independiente de la señal GPS. */
  online: boolean | null;
  /** Android informa ubicaciones simuladas (mock). */
  mocked: boolean | null;
}
export type PointVerdict = 'OK' | 'DUPLICADO' | 'IMPRECISO' | 'SALTO_IMPOSIBLE' | 'FUERA_DE_ORDEN' | 'COORDENADA_INVALIDA' | 'SIMULADO' | 'RUIDO_DETENIDO';

export interface TrackingConfig {
  movingIntervalS: number;
  stoppedIntervalS: number;
  /** Peor precisión aceptada, en metros. */
  maxAccuracyM: number;
  /** Más rápido que esto entre dos puntos es un salto imposible. */
  maxSpeedKmh: number;
  /** Bajo esta velocidad se considera detenido. */
  stopSpeedKmh: number;
  stopRadiusM: number;
  minStopS: number;
  longStopS: number;
  alertStopS: number;
  /** Sin puntos válidos por más de esto = hueco de señal. */
  gapS: number;
  lowBatteryPct: number;
  /** Multiplica los intervalos con batería baja. */
  lowBatteryFactor: number;
  syncRetryBaseS: number;
  syncRetryMaxS: number;
}
export const DEFAULT_TRACKING: TrackingConfig = {
  movingIntervalS: 10, stoppedIntervalS: 60, maxAccuracyM: 50, maxSpeedKmh: 140, stopSpeedKmh: 4, stopRadiusM: 60,
  minStopS: 180, longStopS: 1200, alertStopS: 2700, gapS: 120, lowBatteryPct: 20, lowBatteryFactor: 3,
  syncRetryBaseS: 5, syncRetryMaxS: 300,
};

export interface TrackGap { fromPointId: Uuid; toPointId: Uuid; startedAt: IsoTime; endedAt: IsoTime; durationS: number; straightM: number; }
export interface TrackResult {
  verdicts: { id: Uuid; verdict: PointVerdict }[];
  /** Metros sumados entre puntos válidos consecutivos. NO incluye los huecos. */
  distanceM: number;
  /** Tramos sin señal. Su línea recta se informa aparte y nunca se suma como recorrido. */
  gaps: TrackGap[];
  /** 0..1: parte de la duración cubierta con señal válida. */
  coverage: number;
  validPoints: number;
  rejectedPoints: number;
  /** Acumulado en metros por punto válido, en orden. */
  cumulative: { id: Uuid; distanceM: number }[];
}

// ───────── Paradas ─────────
export type StopKind = 'NORMAL' | 'PROLONGADA' | 'EN_DEPOSITO' | 'EN_DESTINO' | 'POSIBLE_INCIDENCIA';
/** CENTRAL: la casa de ALAS. Para las paradas cuenta como depósito. */
export type PlaceKind = 'CENTRAL' | 'DEPOSITO' | 'SUCURSAL' | 'CLIENTE' | 'CARGA' | 'DESCARGA' | 'POI';
export interface Geofence { id: Uuid; name: string; kind: PlaceKind; lat: number; lon: number; radiusM: number; isDestination?: boolean; }
export interface DetectedStop {
  lat: number; lon: number;
  startedAt: IsoTime;
  /** null = sigue detenido. */
  endedAt: IsoTime | null;
  durationS: number;
  kind: StopKind;
  geofenceId: Uuid | null;
  /** Superó alertStopS fuera de un lugar conocido. Es un aviso para revisar, no una irregularidad. */
  alert: boolean;
}

// ───────── Viajes ─────────
export type TripStatus = 'PROGRAMADO' | 'EN_CURSO' | 'FINALIZADO' | 'EN_REVISION' | 'APROBADO' | 'LIQUIDADO' | 'ANULADO';
/** SIN_CONEXION y PENDIENTE_SYNC se derivan de la última comunicación; no se guardan como estado. */
export type LinkState = 'EN_LINEA' | 'SIN_CONEXION' | 'PENDIENTE_SYNC';
export type GpsState = 'OK' | 'SIN_SENAL' | 'IMPRECISO' | 'DESCONOCIDO';
export type Role = 'ADMIN' | 'OPERADOR' | 'FINANZAS' | 'CONDUCTOR' | 'PROVEEDOR';

// ───────── Sincronización ─────────
export interface TripStart {
  id: Uuid; truckId: Uuid; driverId: Uuid; plannedTripId: Uuid | null; startedAt: IsoTime; odometerStartKm: number | null;
  originPlaceId: Uuid | null; destinationPlaceId: Uuid | null; originText: string | null; destinationText: string | null;
  startLat: number | null; startLon: number | null;
  /** Dónde queda `destinationText`, si se buscó o se marcó en el mapa. */ destinationLat?: number | null; destinationLon?: number | null;
}
export interface TripFinish { tripId: Uuid; finishedAt: IsoTime; odometerEndKm: number | null; notes: string | null; lastSeq: number; }
export type DriverEventKind = 'INCIDENCIA' | 'OBSERVACION' | 'GPS_PERDIDO' | 'GPS_RECUPERADO' | 'RED_PERDIDA' | 'RED_RECUPERADA' | 'APP_REINICIADA' | 'PERMISO_REVOCADO';
export interface DriverEvent { id: Uuid; tripId: Uuid; kind: DriverEventKind; occurredAt: IsoTime; lat: number | null; lon: number | null; note: string | null; /** El conductor cambió o corrió el destino en viaje. */ destination?: TripDestination | null; }
export interface TripDestination { placeId: Uuid | null; text: string | null; lat: number | null; lon: number | null }
/** Un lote. Todo lleva id generado en el dispositivo: reenviarlo no duplica. */
export interface SyncBatch { batchId: Uuid; deviceId: string; sentAt: IsoTime; pendingAfter: number; starts: TripStart[]; points: GpsPoint[]; events: DriverEvent[]; finishes: TripFinish[]; }
export interface SyncReject { id: Uuid; code: string; message: string; /** false: no reintentar; conservar en el teléfono y mostrarlo. */ retryable: boolean; }
/** Solo lo que figura en `acked` está guardado de forma durable; recién ahí el móvil lo marca sincronizado. */
export interface SyncAck { batchId: Uuid; serverTime: IsoTime; acked: { starts: Uuid[]; points: Uuid[]; events: Uuid[]; finishes: Uuid[] }; rejected: SyncReject[]; config: TrackingConfig; /** Cambia cuando la base volvió a una copia: el teléfono manda de nuevo lo que todavía guarda. */ epoch?: string; }

// ───────── Distancias y liquidación ─────────
export type Currency = 'PYG' | 'USD';
export type VehicleType = 'CAMIONETA' | 'FURGON' | 'CAMION_LIVIANO' | 'CAMION_MEDIANO' | 'CAMION_PESADO' | 'TRACTO';
export interface Tariff {
  id: Uuid; truckId: Uuid | null; providerId: Uuid | null; vehicleType: VehicleType | null; routeId: Uuid | null;
  /** Una de las dos: precio por km (decimal exacto) o precio fijo por viaje (unidad mínima de la moneda). Ambas como texto. */
  pricePerKm: string | null; fixedMinor: string | null; currency: Currency;
  /** Fechas YYYY-MM-DD (America/Asuncion), ambas inclusive. */
  validFrom: string; validTo: string | null; active: boolean;
}
export interface TariffQuery { truckId: Uuid; providerId: Uuid; vehicleType: VehicleType; routeId: Uuid | null; date: string; }
export type TariffLevel = 'CAMION' | 'PROVEEDOR_RUTA' | 'PROVEEDOR_TIPO' | 'PROVEEDOR' | 'RUTA' | 'TIPO' | 'GENERAL';
export interface ValidationConfig { maxDiffPct: number; maxDiffKm: number; minCoverage: number; maxRouteDeviationPct: number; maxTripKm: number; /** false: los km salen solo del GPS y el odómetro ni se pide ni se mira. */ useOdometer: boolean; }
export const DEFAULT_VALIDATION: ValidationConfig = { maxDiffPct: 5, maxDiffKm: 10, minCoverage: 0.9, maxRouteDeviationPct: 15, maxTripKm: 2500, useOdometer: false };
export type DistanceIssue = 'ODOMETRO_FALTANTE' | 'ODOMETRO_RETROCEDE' | 'ODOMETRO_EXCESIVO' | 'GPS_INSUFICIENTE' | 'GPS_EXCESIVO' | 'COBERTURA_BAJA' | 'DIFERENCIA_GPS_ODOMETRO' | 'DESVIO_DE_RUTA' | 'RUTA_NO_DISPONIBLE' | 'UBICACION_SIMULADA' | 'SALTO_GPS';
export interface DistanceInput { odometerStartKm: number | null; odometerEndKm: number | null; gpsM: number; coverage: number; validPoints: number; mockedPoints: number; routeM: number | null; /** Línea recta de los tramos sin señal. No se suma: solo dice cuánto falta, como mínimo. */ unmeasuredM?: number; }
export interface DistanceValidation {
  odometerM: number | null; gpsM: number; routeM: number | null; diffPct: number | null;
  issues: { code: DistanceIssue; severity: 'INFO' | 'REVISION'; detail: string }[];
  /** null = las fuentes no coinciden o faltan; una persona debe reconocer los km. */
  suggestedM: number | null; needsReview: boolean;
}
export type ExtraKind = 'VIATICO' | 'PEAJE' | 'AJUSTE';
/** Importes en la unidad mínima de la moneda (PYG: guaraní; USD: centavo) como bigint. */
export interface SettlementLine { /** null solo a precio fijo. */ recognizedM: number | null; pricePerKm: string | null; fixedMinor: bigint | null; currency: Currency; baseMinor: bigint; extras: { kind: ExtraKind; amountMinor: bigint; reason: string }[]; totalMinor: bigint; }
