import type { Currency, DistanceIssue, DriverEventKind, ExtraKind, GpsState, LinkState, PlaceKind, Role, StopKind, TariffLevel, TripStatus, VehicleType } from '@alas/core/types';
import type { ActivityKind, AlertKind, ReportKind, SettlementStatus } from './types.ts';

export type Tone = 'slate' | 'brand' | 'green' | 'amber' | 'red' | 'violet';
export type Meta = { label: string; tone: Tone };

export const TRIP_STATUS: Record<TripStatus, Meta> = {
  PROGRAMADO: { label: 'Programado', tone: 'slate' }, EN_CURSO: { label: 'En curso', tone: 'brand' }, FINALIZADO: { label: 'Finalizado', tone: 'violet' },
  EN_REVISION: { label: 'A revisar', tone: 'amber' }, APROBADO: { label: 'Aprobado', tone: 'green' }, LIQUIDADO: { label: 'En pago', tone: 'green' }, ANULADO: { label: 'Anulado', tone: 'red' },
};
export const SETTLEMENT_STATUS: Record<SettlementStatus, Meta> = {
  BORRADOR: { label: 'Falta aprobar', tone: 'amber' }, APROBADA: { label: 'Falta pagar', tone: 'brand' }, PAGADA: { label: 'Pagado', tone: 'green' }, ANULADA: { label: 'Anulado', tone: 'red' },
};
export const GPS_STATE: Record<GpsState, Meta> = {
  OK: { label: 'Con señal', tone: 'green' }, SIN_SENAL: { label: 'Sin señal', tone: 'red' }, IMPRECISO: { label: 'Poco preciso', tone: 'amber' }, DESCONOCIDO: { label: 'Sin dato', tone: 'slate' },
};
export const LINK_STATE: Record<LinkState, Meta> = {
  EN_LINEA: { label: 'Conectado', tone: 'green' }, SIN_CONEXION: { label: 'Sin conexión', tone: 'red' }, PENDIENTE_SYNC: { label: 'Datos atrasados', tone: 'amber' },
};
export const STOP_KIND: Record<StopKind, Meta> = {
  NORMAL: { label: 'Parada', tone: 'slate' }, PROLONGADA: { label: 'Parada larga', tone: 'amber' }, EN_DEPOSITO: { label: 'En depósito', tone: 'brand' }, EN_DESTINO: { label: 'En destino', tone: 'green' }, POSIBLE_INCIDENCIA: { label: 'Para revisar', tone: 'red' },
};
export const EVENT_KIND: Record<DriverEventKind, Meta> = {
  INCIDENCIA: { label: 'Incidencia', tone: 'red' }, OBSERVACION: { label: 'Observación', tone: 'brand' }, GPS_PERDIDO: { label: 'GPS perdido', tone: 'amber' }, GPS_RECUPERADO: { label: 'GPS recuperado', tone: 'green' },
  RED_PERDIDA: { label: 'Sin internet', tone: 'amber' }, RED_RECUPERADA: { label: 'Internet recuperado', tone: 'green' }, APP_REINICIADA: { label: 'App reiniciada', tone: 'slate' }, PERMISO_REVOCADO: { label: 'Permiso GPS quitado', tone: 'red' },
};
export const ALERT_KIND: Record<AlertKind, Meta> = {
  PARADA_PROLONGADA: { label: 'Parada larga', tone: 'amber' }, PERDIDA_GPS: { label: 'Sin señal GPS', tone: 'red' }, SIN_SINCRONIZAR: { label: 'Sin enviar datos', tone: 'amber' }, DESVIO_RUTA: { label: 'Fuera de ruta', tone: 'red' },
  VIAJE_PROLONGADO: { label: 'Viaje largo', tone: 'amber' }, KM_INCONSISTENTE: { label: 'Revisar km', tone: 'violet' }, SIN_MOVIMIENTO: { label: 'Sin movimiento', tone: 'amber' }, FINALIZACION_PENDIENTE: { label: 'Viaje sin cerrar', tone: 'brand' }, CONFLICTO_VIAJE: { label: 'Viajes cruzados', tone: 'violet' }, REPORTE: { label: 'Aviso', tone: 'red' },
};
export const REPORT_KIND: Record<ReportKind, string> = { ACCIDENTE: 'Accidente', AVERIA: 'Avería', DEMORA: 'Demora', OTRO: 'Otro aviso' };
export const ACTIVITY_KIND: Record<ActivityKind, string> = { INICIO: 'Inicios', PARADA: 'Paradas', LLEGADA: 'Llegadas', FIN: 'Finalizados', REPORTE: 'Avisos', ALERTA: 'Alertas', INFORME: 'Reportes' };
export const VEHICLE: Record<VehicleType, string> = { CAMIONETA: 'Camioneta', FURGON: 'Furgón', CAMION_LIVIANO: 'Camión liviano', CAMION_MEDIANO: 'Camión mediano', CAMION_PESADO: 'Camión pesado', TRACTO: 'Tractocamión' };
export const PLACE_KIND: Record<PlaceKind, string> = { CENTRAL: 'Casa central', DEPOSITO: 'Depósito', SUCURSAL: 'Sucursal', CLIENTE: 'Cliente', CARGA: 'Punto de carga', DESCARGA: 'Punto de descarga', POI: 'Otro lugar' };
export const EXTRA_KIND: Record<ExtraKind, string> = { VIATICO: 'Viático', PEAJE: 'Peaje', AJUSTE: 'Ajuste' };
export const ROLE: Record<Role, string> = { ADMIN: 'Administrador', OPERADOR: 'Supervisor', FINANZAS: 'Finanzas', CONDUCTOR: 'Conductor', PROVEEDOR: 'Proveedor' };
/** Qué hace cada uno, en una línea. */
export const ROLE_NOTE: Record<Role, string> = { ADMIN: 'Ve y maneja todo, también pagos y usuarios', OPERADOR: 'Sigue el mapa, los viajes y las alertas', PROVEEDOR: 'Inicia sus viajes y ve sus camiones', CONDUCTOR: 'Maneja con la app del celular', FINANZAS: 'Ya no se usa' };
export const CURRENCY: Record<Currency, string> = { PYG: 'Guaraníes', USD: 'Dólares' };
export const TRUCK_STATE = { ACTIVO: { label: 'Activo', tone: 'green' }, MANTENIMIENTO: { label: 'En mantenimiento', tone: 'amber' }, INACTIVO: { label: 'Inactivo', tone: 'slate' } } as const satisfies Record<string, Meta>;
/** En el orden en que se aplican. */
export const TARIFF_LEVEL: Record<TariffLevel, string> = {
  CAMION: 'Camión', PROVEEDOR_RUTA: 'Proveedor y ruta', PROVEEDOR_TIPO: 'Proveedor y tipo', PROVEEDOR: 'Proveedor', RUTA: 'Ruta', TIPO: 'Tipo de vehículo', GENERAL: 'General',
};
const REVIEW: Record<DistanceIssue | 'DOS_TELEFONOS' | 'CAMION_NO_ASIGNADO_AL_SALIR' | 'RELOJ_DEL_TELEFONO_ADELANTADO' | 'ODOMETRO_MENOR_AL_DE_REFERENCIA' | 'VIAJE_SIMULTANEO' | 'FALTAN_PUNTOS_POR_SINCRONIZAR' | 'CERRADO_DESDE_LA_OFICINA', string> = {
  ODOMETRO_FALTANTE: 'Falta odómetro', ODOMETRO_RETROCEDE: 'Odómetro final menor al inicial', ODOMETRO_EXCESIVO: 'Demasiados km en odómetro', GPS_EXCESIVO: 'Demasiados km en GPS', GPS_INSUFICIENTE: 'Pocos datos GPS',
  COBERTURA_BAJA: 'Muchos tramos sin GPS', SALTO_GPS: 'Faltan km sin GPS', DOS_TELEFONOS: 'Dos teléfonos a la vez', DIFERENCIA_GPS_ODOMETRO: 'GPS y odómetro no coinciden', DESVIO_DE_RUTA: 'Km distintos a la ruta', RUTA_NO_DISPONIBLE: 'Sin ruta para comparar', UBICACION_SIMULADA: 'Ubicación simulada',
  CAMION_NO_ASIGNADO_AL_SALIR: 'Camión no asignado al conductor', RELOJ_DEL_TELEFONO_ADELANTADO: 'Hora del teléfono adelantada', ODOMETRO_MENOR_AL_DE_REFERENCIA: 'Odómetro inicial menor al anterior', VIAJE_SIMULTANEO: 'Otro viaje al mismo tiempo', FALTAN_PUNTOS_POR_SINCRONIZAR: 'Faltan datos del teléfono', CERRADO_DESDE_LA_OFICINA: 'Cerrado desde la oficina',
};
/** Código → frase. Lo desconocido se muestra legible, no se esconde. */
export const readable = (code: string) => { const s = code.replaceAll('_', ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
export const reviewText = (code: string) => (REVIEW as Record<string, string>)[code] ?? (/^[A-Z_]+$/.test(code) ? readable(code) : code);
export const options = <K extends string>(r: Record<K, string | Meta>) => (Object.entries(r) as [K, string | Meta][]).map(([value, v]) => ({ value, label: typeof v === 'string' ? v : v.label }));
