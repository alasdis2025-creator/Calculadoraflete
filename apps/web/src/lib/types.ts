/** Respuestas de la API que usa el panel (docs/CONTRATOS.md). Lo que el contrato no detalla sigue los nombres del esquema en camelCase. */
import type {
  Currency, DistanceValidation, DriverEventKind, ExtraKind, IsoTime, LinkState, PlaceKind, Role, StopKind, TariffLevel, TripStatus, Uuid, VehicleType,
} from '@alas/core/types';

import type { TruckSize } from '../map/types.ts';
export type { LiveTruck, Track, TrackPoint, Trail, TruckSize, PoiKind, PoiPoint } from '../map/types.ts';
/** Las columnas numeric pueden llegar como texto para no perder decimales. */
export type Numeric = number | string;

export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Me { id: Uuid; username: string; fullName: string; role: Role; driverId?: Uuid | null; providerId?: Uuid | null; privacyAcceptedAt: IsoTime | null; /** Se trabaja con odómetro. Sin este dato, solo GPS. */ odometer?: boolean }
export interface Session { /** Entró sin servidor: no tiene permiso para enviar hasta que el servidor lo confirme. */ offline?: true; token: string; expiresAt: IsoTime; user: Me }

/** GET /trips/start-options. `tripId` = en viaje, no se puede elegir. */
export interface StartTruck { id: Uuid; plate: string; truckName?: string | null; size: TruckSize; providerId: Uuid; providerName: string; driverId: Uuid | null; tripId: Uuid | null; tripCode: string | null; tripDriver: string | null; tripStartedAt: IsoTime | null; mine: boolean; /** Iniciado desde el mapa: otro teléfono lo puede seguir. */ fromMap: boolean; odometerKm: number | null; lastDestinationId: Uuid | null }
export interface StartOptions {
  trucks: StartTruck[]; drivers: { id: Uuid; fullName: string; providerId: Uuid; busyPlate: string | null }[];
  planned: { id: Uuid; code: string; truckId: Uuid; driverId: Uuid; destinationPlaceId: Uuid | null; destinationName: string | null; scheduledFor: IsoTime | null }[];
}

/** GET /trips/upcoming, de la más cercana a la más lejana. */
export interface Upcoming { id: Uuid; code: string; truckId: Uuid; plate: string; truckName?: string | null; providerName: string; driverName: string; scheduledFor: IsoTime }

export interface Dashboard {
  activeTrucks: number; tripsInProgress: number; stoppedTrucks: number; longStops: number; tripsFinished: number; distanceM: number; activeProviders: number;
  estimatedMinor: Partial<Record<Currency, string>>; /** Viajes que quedaron fuera del estimado por no tener tarifa vigente. */ tripsWithoutTariff?: number; openAlerts: number; pendingSync: number; generatedAt: IsoTime; /** Minutos sin comunicarse para dar a un camión por desconectado. */ offlineAfterMin?: number;
}

export interface Trip {
  id: Uuid; code: string; status: TripStatus; /** Viaje de prueba: no se paga. */ demo?: boolean; linkState: LinkState | null; providerId: Uuid; providerName: string; truckId: Uuid; plate: string; truckName?: string | null; driverId: Uuid; driverName: string;
  routeId: Uuid | null; originName: string | null; destinationName: string | null; scheduledFor: IsoTime | null; startedAt: IsoTime | null; finishedAt: IsoTime | null; durationS: number | null;
  odometerStartKm: Numeric | null; odometerEndKm: Numeric | null; gpsM: number; coverage: Numeric | null; routeM: number | null; recognizedM: number | null; stopCount: number; conflictWith: Uuid | null;
  /** Cerrado desde la oficina. */ closedByName?: string | null; closeReason?: string | null; destinationLat?: number | null; destinationLon?: number | null; reviewReasons: string[]; vehicleType: VehicleType; gpsSource: 'APP' | 'DISPOSITIVO' | null; recognizedSource: 'SUGERIDO' | 'AJUSTE' | null; originPlaceId: Uuid | null; destinationPlaceId: Uuid | null; notes: string | null; operatorNotes: string | null; voidReason: string | null;
}
export interface TripStop {
  id: Uuid; lat: number; lon: number; startedAt: IsoTime; endedAt: IsoTime | null; durationS: number; kind: StopKind; placeId: Uuid | null; placeName?: string | null; alert: boolean;
  driverNote: string | null; operatorNote: string | null;
}
export interface TripEvent { id: Uuid; kind: DriverEventKind; occurredAt: IsoTime; receivedAt?: IsoTime; lat: number | null; lon: number | null; note: string | null }
export interface KmAdjustment { id: Uuid; previousM: number | null; correctedM: number; reason: string; userId: Uuid; userName?: string | null; createdAt: IsoTime }
export interface TripExtra { id: Uuid; kind: ExtraKind; amountMinor: string; currency: Currency; reason: string; createdAt: IsoTime; userName?: string | null; settlementItemId?: Uuid | null }
export interface TripDetail extends Trip { stops: TripStop[]; events: TripEvent[]; adjustments: KmAdjustment[]; extras: TripExtra[]; validation: DistanceValidation | null }

export type SettlementStatus = 'BORRADOR' | 'APROBADA' | 'PAGADA' | 'ANULADA';
export interface Settlement {
  id: Uuid; code: string; providerId: Uuid; providerName: string; periodFrom: string; periodTo: string; currency: Currency; status: SettlementStatus; totalMinor: string;
  createdBy: Uuid; createdByName?: string | null; createdAt: IsoTime; approvedBy?: Uuid | null; approvedByName?: string | null; approvedAt: IsoTime | null; voidReason: string | null; itemCount?: number; ruc?: string;
}
/** Cuánto hay en cada paso. Lo pagado es solo del mes pedido. */
export interface SettlementSummary { status: SettlementStatus; currency: Currency; count: number; totalMinor: string }
export interface SettlementItem {
  id: Uuid; tripId: Uuid; tripCode?: string; plate?: string; truckName?: string | null; startedAt?: IsoTime | null; gpsM: number; odometerM: number | null; recognizedM: number | null;
  tariffLevel: TariffLevel; pricePerKm: string | null; fixedMinor: string | null; currency: Currency; baseMinor: string; extrasMinor: string; totalMinor: string; voided: boolean; originName?: string | null; destinationName?: string | null; extras?: { id: Uuid; kind: ExtraKind; amountMinor: string; currency: Currency; reason: string }[];
}
export interface Payment { id?: Uuid; paidOn: string; method: string; reference: string; amountMinor: string; currency: Currency; registeredByName?: string | null; registeredAt?: IsoTime }
export interface SettlementDetail extends Settlement { items: SettlementItem[]; payment?: Payment | null; /** Solo al crear: viajes que quedaron afuera y por qué. */ skipped?: { tripCode: string; reason: string }[] }

export interface Provider { id: Uuid; legalName: string; ruc: string | null; contact: string | null; phone: string | null; email: string | null; notes: string | null; paymentTerms: string | null; active: boolean }
export interface Driver { id: Uuid; userId: Uuid | null; providerId: Uuid; providerName?: string | null; fullName: string; phone: string | null; active: boolean }
export interface Truck {
  /** Con qué modelo se dibuja en el mapa. No interviene en las tarifas. */ size?: TruckSize;
  id: Uuid; plate: string; brand: string | null; model: string | null; year: number | null; providerId: Uuid; providerName?: string | null; vehicleType: VehicleType; capacityKg: Numeric | null; odometerRefKm: Numeric | null;
  status: 'ACTIVO' | 'MANTENIMIENTO' | 'INACTIVO'; driverId?: Uuid | null; driverName?: string | null;
}
export interface Assignment { id: Uuid; providerId: Uuid; providerName?: string | null; driverId: Uuid | null; driverName?: string | null; validFrom: IsoTime; validTo: IsoTime | null; assignedByName?: string | null }
export interface PlaceRow { id: Uuid; name: string; kind: PlaceKind; lat: number; lon: number; radiusM: number; address: string | null; active: boolean }
export interface RouteRow { id: Uuid; name: string; originPlaceId: Uuid; destinationPlaceId: Uuid; plannedM: number | null; plannedSource: string | null; active: boolean }
export interface TariffRow {
  id: Uuid; truckId: Uuid | null; providerId: Uuid | null; vehicleType: VehicleType | null; routeId: Uuid | null; pricePerKm: string | null; fixedMinor: string | null; currency: Currency; validFrom: string; validTo: string | null; active: boolean; notes?: string | null;
}
export interface UserRow { id: Uuid; username: string; fullName: string; role: Role; providerId?: Uuid | null; active: boolean }
export interface DeviceRow { id: Uuid; imei: string; truckId: Uuid | null; model: string | null; simIccid: string | null; active: boolean; lastContact: IsoTime | null }

export type AlertKind = 'PARADA_PROLONGADA' | 'PERDIDA_GPS' | 'SIN_SINCRONIZAR' | 'DESVIO_RUTA' | 'VIAJE_PROLONGADO' | 'KM_INCONSISTENTE' | 'SIN_MOVIMIENTO' | 'FINALIZACION_PENDIENTE' | 'CONFLICTO_VIAJE' | 'REPORTE';
export type ReportKind = 'ACCIDENTE' | 'AVERIA' | 'DEMORA' | 'OTRO';
export type MessageKind = 'TEXTO' | ReportKind;
/** Una conversación por proveedor. */
export interface ChatRow { providerId: Uuid; providerName: string; lastKind: MessageKind | null; lastBody: string | null; lastAt: IsoTime | null; lastFromOffice: boolean | null; lastSeq: number; onTrip: number; unread: number; unreadReports: number }
export interface Message { id: Uuid; seq: number; providerId: Uuid; fromOffice: boolean; kind: MessageKind; body: string; tripId: Uuid | null; tripCode: string | null; truckId: Uuid | null; truckName?: string | null; plate: string | null; lat: number | null; lon: number | null; sentAt: IsoTime; createdAt: IsoTime; senderName: string; resolved: boolean }
/** Lo que el sistema cuenta solo. `sub`: de qué aviso habla. */
export interface AutoMessage { id: string; kind: 'INICIO' | 'PARADA' | 'LLEGADA' | 'FIN' | 'RECIBIDO' | 'RESUELTO'; at: IsoTime; sub: ReportKind | null; truckName?: string | null; plate: string | null; destination: string | null; distanceM: number | null }
/** `seenSeq`: hasta dónde leyó el otro lado. */
export interface Thread { items: Message[]; auto: AutoMessage[]; nextCursor: string | null; seenSeq: number }
export type ActivityKind = 'INICIO' | 'PARADA' | 'LLEGADA' | 'FIN' | 'REPORTE' | 'ALERTA' | /** Un PDF de viajes que se sacó o se volvió a bajar. */ 'INFORME';
export interface ActivityRow {
  id: string; kind: ActivityKind; at: IsoTime; endedAt: IsoTime | null; tripId: Uuid | null; tripCode: string | null; tripStatus: TripStatus | null; truckId: Uuid | null; plate: string | null; truckName?: string | null; providerId: Uuid | null; providerName: string | null; driverName: string | null;
  detail: string | null; /** Clase de parada, de aviso o de alerta. */ sub: string | null; lat: number | null; lon: number | null; resolvedAt: IsoTime | null; originName: string | null; destinationName: string | null; startedAt: IsoTime | null; finishedAt: IsoTime | null; distanceM: number | null;
}
export interface AlertRow {
  id: Uuid; kind: AlertKind; tripId: Uuid | null; tripCode?: string | null; truckId: Uuid | null; plate?: string | null; truckName?: string | null; providerId: Uuid | null; providerName?: string | null; detail: string;
  createdAt: IsoTime; resolvedAt: IsoTime | null; resolvedByName?: string | null; resolution: string | null;
}
/** Una entrada al sistema, o un intento que no entró. Sin `userId`: ese usuario no existe. */
export interface AccessRow { id: string; at: IsoTime; userId: Uuid | null; userName: string | null; username: string | null; userRole: Role | null; providerName: string | null; ip: string | null; userAgent: string | null; lastSeenAt: IsoTime | null; leftAt: IsoTime | null; state: 'EN_LINEA' | 'ABIERTA' | 'CERRADA' | 'FALLIDO' | 'BLOQUEADO' }
export interface AuditRow { id: string | number; at: IsoTime; userId: Uuid | null; userName?: string | null; userRole?: Role | null; action: string; entity: string; entityId: string | null; before: unknown; after: unknown; ip: string | null }
export interface MonthlyRow {
  providerId: Uuid; providerName: string; trips: number; gpsM: number | null; odometerM: number | null; recognizedM: number | null;
  pendingTrips: number; reviewTrips: number; settledMinor: Record<Currency, string>; paidMinor: Record<Currency, string>;
}
export type Settings = Record<string, Record<string, unknown>>;

/** Un viaje terminado con su precio. `note` dice por qué no lo tiene. */
export interface TripReportRow {
  id: Uuid; code: string; status: TripStatus; providerId: Uuid; providerName: string; truckId: Uuid; plate: string; truckName?: string | null; driverName: string; originName: string | null; destinationName: string | null;
  startedAt: IsoTime | null; finishedAt: IsoTime | null; durationS: number | null; stopCount: number; gpsM: number; recognizedM: number | null;
  price: { currency: Currency; pricePerKm: string | null; fixedMinor: string | null; baseMinor: string; extrasMinor: string; totalMinor: string; final: boolean } | null; note: string | null; /** El último reporte que lo incluye. */ report: { id: Uuid; code: string; at: IsoTime; byOffice: boolean; byName: string } | null;
}
export type ReportFormat = 'LISTA' | 'HOJAS' | 'COMPLETO';
/** Un reporte ya sacado. `amountMinor` null = no tiene importes, o el rol no los ve. */
export interface MadeReport { id: Uuid; code: string; providerId: Uuid | null; providerName: string | null; byOffice: boolean; format: ReportFormat; dateFrom: string; dateTo: string; trips: number; distanceM: number; amountMinor: Record<Currency, string> | null; repeated: number; createdAt: IsoTime; createdByName: string; downloads: number; lastDownloadAt: IsoTime | null; canOpen: boolean }
export interface MadeReportDetail extends MadeReport {
  items: { id: Uuid; repeated: boolean; code: string; plate: string; truckName: string | null; driverName: string; providerName: string; originName: string | null; destinationName: string | null; startedAt: IsoTime | null; distanceM: number; price: TripReportRow['price']; /** El que ya lo tenía. */ before: string | null }[];
  history: { id: Uuid; at: IsoTime; byOffice: boolean; byName: string }[];
}
export interface DailyItem { id: string; kind: AlertKind | 'REVISAR' | 'SIN_CERRAR'; detail: string | null; reasons: string[]; at: IsoTime; tripId: Uuid | null; tripCode: string | null; truckId: Uuid | null; plate: string | null; truckName: string | null; providerName: string | null }
/** Un día de trabajo. `amountMinor` null = el rol no ve importes. */
export interface DailySummary { day: string; today: boolean; trips: number; distanceM: number; trucks: number; onRoad: number; amountMinor: Record<Currency, string> | null; /** Terminados y revisados que no tienen tarifa. */ unpriced: number; week: { day: string; trips: number; distanceM: number }[]; attention: DailyItem[]; by: 'PROVEEDOR' | 'CAMION'; groups: { id: Uuid; name: string; plate: string | null; trips: number; distanceM: number; trucks: number; amountMinor: Record<Currency, string> | null }[] }
export interface TripReport { items: TripReportRow[]; /** El rol ve importes. */ prices: boolean; more: boolean; /** Terminados que faltan revisar: no están en la lista. */ review: number; totals: { trips: number; distanceM: number; unpriced: number; amountMinor: Record<Currency, string> } }
