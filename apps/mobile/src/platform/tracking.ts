import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import type { LocationSource } from '@alas/core/types';
import type { RawFix } from '../data/store.ts';
import { AppError } from '../data/store.ts';
import { systemIntervalS } from '../domain/recorder.ts';
import { currentNotice, showTrip, showTripSoon } from './notice.ts';
import { isPrecise } from './phone.ts';
import { getRuntime } from './runtime.ts';
import type { Runtime } from './runtime.ts';

export const TASK = 'alas-recorrido';
export const SOURCE: LocationSource = Platform.OS === 'ios' ? 'APP_IOS' : 'APP_ANDROID';
const WATCHDOG = 'alas-sin-registro', CHANNEL = 'avisos';
const WATCHDOG_S = 300;

/** iOS informa -1 cuando no conoce velocidad o rumbo. */
const known = (n: number | null): number | null => (n === null || n < 0 || !Number.isFinite(n) ? null : n);
export const toRaw = (l: Location.LocationObject): RawFix => ({
  t: Math.round(l.timestamp), lat: l.coords.latitude, lon: l.coords.longitude, accuracyM: known(l.coords.accuracy), speedMps: known(l.coords.speed),
  headingDeg: known(l.coords.heading), altitudeM: l.coords.altitude, mocked: l.mocked ?? null,
});

/** Ubicaciones que no se pudieron guardar (disco lleno, base sin abrir). Se reintentan con la próxima; si la app muere antes, se pierden. */
let unsaved: RawFix[] = [];
export let lastStorageError: string | null = null;

// Se define al cargar el módulo: Android puede arrancar la app sin pantalla solo para ejecutar esto.
TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  unsaved.push(...(data?.locations ?? []).map(toRaw));
  let rt: Runtime;
  try {
    rt = await getRuntime();
    const batch = unsaved;
    rt.recorder.record(batch, { source: SOURCE });
    unsaved = unsaved.slice(batch.length);
    lastStorageError = null;
  } catch (e) {
    lastStorageError = e instanceof Error ? e.message : String(e);
    console.warn('No se pudo guardar la ubicación', e);
    return;
  }
  if (error) console.warn('Tarea de ubicación', error.code, error.message);
  // De acá en adelante el punto ya está en disco: nada de lo que falle puede perderlo.
  try {
    const trip = rt.store.activeTrip();
    if (!trip) { await stopTracking(); return; }
    rt.store.distanceM(trip.id);
    await rt.refreshPhone();
    showTrip(rt);
    await armWatchdog();
  } catch (e) { console.warn('Después de guardar', e); }
  // Android limita cuánto pueden durar estas tareas y, pasado el límite, no entrega más ubicaciones: el envío va aparte, sostenido por el aviso de viaje en curso.
  const sent = rt.sync({ budgetMs: 15_000 });
  if (Platform.OS === 'ios') await sent;
});

/** Intervalo vigente en este proceso; null = todavía no se pidió. */
let applied: number | null = null, appliedMs = 0;
let starting: Promise<void> | null = null;
let armedMs = 0;

/**
 * Deja el seguimiento como corresponde: encendido con viaje activo, apagado sin viaje.
 * En Android solo se puede encender o reconfigurar con la app a la vista (el módulo nativo lanza un error si no lo está),
 * por eso se pide siempre el ritmo de movimiento y el de detenido se aplica al guardar.
 */
export function ensureTracking(rt: Runtime): Promise<void> {
  starting ??= (async () => {
    if (!rt.store.activeTrip()) { await stopTracking(); return; }
    // No se puede encender sin la app a la vista, pero el aviso queda puesto: si nadie la abre, el conductor se entera.
    if (AppState.currentState !== 'active') { if (!armedMs) await armWatchdog(true); return; }
    const cfg = rt.store.tracking(), every = systemIntervalS(rt.recorder.phone, cfg), started = await Location.hasStartedLocationUpdatesAsync(TASK);
    // Con el GPS apagado Android acepta el pedido y no lo cumple: no cuenta como encendido y se pide de nuevo cuando vuelve.
    if (rt.recorder.phone.servicesOn === false) { applied = null; if (started) { if (!armedMs) await armWatchdog(true); return; } }
    const quietMs = Date.now() - Math.max(appliedMs, rt.recorder.lastFixAt ?? 0);
    if (started && applied === every && Math.abs(quietMs) < cfg.gapS * 1000) { showTrip(rt); return; }
    const notice = currentNotice(rt);
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.BestForNavigation, timeInterval: every * 1000, distanceInterval: 0,
      // Con la pantalla bloqueada los puntos llegan juntos: cada entrega despierta a la app y Android limita cuántas veces. Se guardan todos.
      deferredUpdatesInterval: Math.max(every, Math.min(30, Math.floor(cfg.gapS / 3))) * 1000,
      activityType: Location.ActivityType.AutomotiveNavigation, pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true,
      foregroundService: { notificationTitle: notice?.title ?? 'Viaje en curso', notificationBody: notice?.body ?? 'Registrando tu ubicación', notificationColor: '#0D5B83', killServiceOnDestroy: false },
    });
    applied = rt.recorder.phone.servicesOn === false ? null : every; appliedMs = Date.now();
    showTripSoon(rt);
    await armWatchdog(true);
  })().finally(() => { starting = null; });
  return starting;
}

export async function stopTracking(): Promise<void> {
  applied = null;
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  armedMs = 0;
  await Notifications.cancelScheduledNotificationAsync(WATCHDOG).catch(() => {});
  await Notifications.dismissNotificationAsync(WATCHDOG).catch(() => {});
}

/**
 * Aviso programado que cada punto posterga. Si el sistema mata la app o el teléfono se reinicia, nadie lo posterga y aparece.
 * Se repite porque, al encender el teléfono, expo-notifications descarta un aviso único cuya hora ya pasó.
 * No reanuda el seguimiento: le pide al conductor que abra la app, que es lo que Android exige para volver a registrar.
 */
async function armWatchdog(force = false): Promise<void> {
  if (!force && Math.abs(Date.now() - armedMs) < 60_000) return;
  armedMs = Date.now();
  // Si el aviso ya había aparecido, dejó de ser cierto.
  await Notifications.dismissNotificationAsync(WATCHDOG).catch(() => {});
  await Notifications.scheduleNotificationAsync({
    identifier: WATCHDOG,
    content: { title: 'Viaje sin registrar', body: 'Revisá que el GPS esté encendido y abrí la app.' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: WATCHDOG_S, repeats: true, channelId: CHANNEL },
  });
}

export async function setupNotifications(): Promise<void> {
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Avisos del viaje', importance: Notifications.AndroidImportance.HIGH, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC });
}

/** Posición para la salida o la llegada. Sin señal devuelve null: el viaje puede empezar igual y queda sin coordenada inicial. */
export async function currentFix(timeoutMs = 15_000): Promise<RawFix | null> {
  try {
    const l = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), new Promise<null>((r) => setTimeout(r, timeoutMs, null))]);
    return l && toRaw(l);
  } catch { return null; }
}

/** Hora de la última posición que el teléfono ya tenía: al salir sin señal, lo que no sea más nuevo no es de este viaje. */
export async function lastKnownMs(): Promise<number | null> {
  try { const l = await Location.getLastKnownPositionAsync(); return l && Math.round(l.timestamp); } catch { return null; }
}

export async function requireCanTrack(): Promise<void> {
  if (!(await Location.hasServicesEnabledAsync())) throw new AppError('GPS_APAGADO', 'Encendé la ubicación del teléfono.');
  const p = await Location.getForegroundPermissionsAsync();
  if (!p.granted) throw new AppError('SIN_PERMISO', 'Permití la ubicación en Ajustes.');
  if (!isPrecise(p)) throw new AppError('SIN_PRECISION', 'Activá la ubicación precisa en Ajustes.');
}
