import { duration } from '../lib/format.ts';
import type { LiveTruck, TruckStatus } from './types.ts';

/** Colores y textos de estado: los usa el mapa y sirven para la leyenda de la pantalla. */
export const TRUCK_STATUS: Record<TruckStatus, { label: string; color: string }> = {
  EN_MOVIMIENTO: { label: 'En movimiento', color: '#16a34a' },
  DETENIDO: { label: 'Detenido', color: '#f59e0b' },
  SIN_SENAL_GPS: { label: 'Sin GPS', color: '#dc2626' },
  SIN_CONEXION: { label: 'Sin internet', color: '#64748b' },
};

/**
 * Color principal. Sin conexión manda sobre el resto: si el teléfono no se comunica, su último estado de GPS
 * y de movimiento es viejo. PENDIENTE_SYNC no es falta de conexión. El mapa dibuja además un aro rojo cuando
 * falta GPS, así las dos fallas a la vez se ven a la vez.
 */
export function truckStatus(t: Pick<LiveTruck, 'gpsState' | 'linkState' | 'stopped'>): TruckStatus {
  if (t.linkState === 'SIN_CONEXION') return 'SIN_CONEXION';
  if (t.gpsState === 'SIN_SENAL' || t.gpsState === 'DESCONOCIDO') return 'SIN_SENAL_GPS';
  return t.stopped ? 'DETENIDO' : 'EN_MOVIMIENTO';
}

type Said = Pick<LiveTruck, 'gpsState' | 'linkState' | 'stopped' | 'stoppedAt'> & Partial<Pick<LiveTruck, 'tripId' | 'startedAt' | 'lastContact'>>;
/** En viaje, pero ningún teléfono se conectó desde la salida: no es un corte, falta poner el GPS. */
export const neverJoined = (t: Partial<Pick<LiveTruck, 'tripId' | 'startedAt' | 'lastContact'>>): boolean => !!t.tripId && !!t.startedAt && (!t.lastContact || Date.parse(t.lastContact) < Date.parse(t.startedAt));
const JOIN = 'Falta conectar GPS';

/** Estado con su tiempo: "Detenido 25 min". */
export function statusText(t: Said, now: number): string {
  if (t.linkState === 'SIN_CONEXION' && neverJoined(t)) return JOIN;
  const s = truckStatus(t);
  return s === 'DETENIDO' && t.stoppedAt ? `Detenido ${duration(Math.max(60, (now - Date.parse(t.stoppedAt)) / 1000))}` : TRUCK_STATUS[s].label;
}

/** Chips de la ficha. Si faltan GPS e internet a la vez, van los dos. */
export function truckChips(t: Said, now = Date.now()): { status: TruckStatus; label: string }[] {
  if (t.linkState === 'SIN_CONEXION' && neverJoined(t)) return [{ status: 'SIN_SENAL_GPS', label: JOIN }];
  const chips: { status: TruckStatus; label: string }[] = [];
  if (t.linkState === 'SIN_CONEXION') chips.push({ status: 'SIN_CONEXION', label: 'Sin internet' });
  if (t.gpsState === 'SIN_SENAL' || t.gpsState === 'DESCONOCIDO') chips.push({ status: 'SIN_SENAL_GPS', label: 'Sin GPS' });
  if (chips.length === 0) chips.push(t.stopped ? { status: 'DETENIDO', label: statusText(t, now) } : { status: 'EN_MOVIMIENTO', label: 'En movimiento' });
  return chips;
}
