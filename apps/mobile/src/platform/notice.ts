import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { RoutePath } from '@alas/core/guide';
import { destinationOf } from '../domain/destination.ts';
import { GUIDE_AT, GUIDE_KEY, guideTarget } from '../domain/follower.ts';
import { leftOn, tripNotice } from '../domain/notice.ts';
import type { TripNotice } from '../domain/notice.ts';
import { nameById, sizeOf } from '../domain/truck.ts';
import type { Runtime } from './runtime.ts';

/** Módulo propio, en `modules/aviso-viaje`. En iPhone no existe: ahí el sistema muestra su propio indicador. */
interface Native { mostrar(n: TripNotice): boolean; pedirBateria(): boolean; inicioAutomatico(): boolean | null; abrirInicioAutomatico(): boolean }
const native = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('AvisoViaje') : null;

export function currentNotice(rt: Runtime): TripNotice | null {
  const trip = rt.store.activeTrip();
  if (!trip) return null;
  const boot = rt.bootstrap(), to = destinationOf(trip, boot, rt.store.movedTo(trip.id)), last = rt.store.lastPoint(trip.id);
  const saved = to !== null && typeof to !== 'string' ? rt.store.get<{ target: string; path: RoutePath }>(GUIDE_KEY) : null;
  const path = saved && to !== null && typeof to !== 'string' && saved.target === guideTarget(trip.id, to) ? saved.path : null;
  return tripNotice(
    { destination: trip.destination, startedMs: trip.started_ms, distanceM: trip.distance_m, truck: nameById(boot?.trucks, trip.truck_id, trip.plate), size: sizeOf(boot?.trucks.find((k) => k.id === trip.truck_id)) },
    leftOn(path, last && { lat: last.lat, lon: last.lon, accuracyM: last.accuracy_m }, rt.store.get<number>(GUIDE_AT) ?? 0), rt.recorder.phone.servicesOn === false);
}
/** Pone al día la notificación del viaje. Un error acá no puede frenar el registro. */
export function showTrip(rt: Runtime): boolean {
  try { const n = native && currentNotice(rt); return n ? native.mostrar(n) : false; } catch (e) { console.warn('aviso del viaje', e); return false; }
}
/** Recién encendido el seguimiento, Android tarda un momento en ponerla. */
export function showTripSoon(rt: Runtime, tries = 6): void {
  if (!native || showTrip(rt) || tries <= 0) return;
  setTimeout(() => showTripSoon(rt, tries - 1), 700);
}

const quiet = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
export const askBattery = (): boolean => quiet(() => native?.pedirBateria()) ?? false;
/** null: esta marca de teléfono no lo necesita. */
export const autoStart = (): boolean | null => quiet(() => native?.inicioAutomatico()) ?? null;
export const openAutoStart = (): boolean => quiet(() => native?.abrirInicioAutomatico()) ?? false;
