// El teléfono que va en el camión: toma la ubicación, la guarda y la manda. Sin señal se acumula y sale al volver.
import { useSyncExternalStore } from 'react';
import { ApiError } from './api.ts';
import { haversineM } from '@alas/core/gps';
import { previewing, READ_ONLY } from './preview.ts';
import { api } from './session.tsx';
import type { TripDetail } from './types.ts';

export interface Fix { lat: number; lon: number; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; at: number }
export interface QueuedPoint { id: string; seq: number; lat: number; lon: number; deviceTime: string; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; batteryPct: number | null }
interface Saved { tripId: string; truckId: string; seq: number; queue: QueuedPoint[]; finish: { finishedAt: string; odometerEndKm: number | null } | null }
export type GpsPhase = 'BUSCANDO' | 'OK' | 'DENEGADO' | 'SIN_SENAL';
export interface TrackerState { trip: { id: string; truckId: string } | null; gps: GpsPhase; fix: Fix | null; pending: number; ending: boolean; /** Viaje recién terminado, con sus km. */ done: TripDetail | null; /** Por qué este teléfono dejó de seguir el viaje. */ lost: string | null }

const KEY = 'alas-fleet-viaje', DEVICE = 'alas-fleet-equipo', MOVING_MS = 5_000, STILL_MS = 45_000, STILL_M = 15, BATCH = 500;
/** De todas las posiciones que da el teléfono: seguido en marcha, de vez en cuando quieto y nunca una sin precisión. */
export function worthKeeping(last: Fix | null, now: Fix): boolean {
  if (now.accuracyM !== null && now.accuracyM > 200) return false;
  if (!last) return true;
  const wait = now.at - last.at;
  return wait >= STILL_MS || (wait >= MOVING_MS && haversineM(last, now) >= Math.max(STILL_M, (now.accuracyM ?? 0) / 2));
}
/** Un error de red o del servidor se reintenta; un rechazo es definitivo. */
export const isFinal = (e: unknown): boolean => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* sin espacio: sigue en memoria */ } } };
let memoryId: string | null = null;
/** Identifica a este teléfono, no a la persona: varios comparten el usuario del proveedor. */
export function deviceId(): string {
  let id = store.get(DEVICE) ?? memoryId;
  if (!id) { id = crypto.randomUUID(); memoryId = id; store.set(DEVICE, id); }
  return id;
}
function read(): Saved | null { try { return JSON.parse(store.get(KEY) ?? 'null') as Saved | null; } catch { return null; } }

let saved: Saved | null = null, kept: Fix | null = null, watch: number | null = null, timer: ReturnType<typeof setInterval> | null = null, sending = false, lock: WakeLockSentinel | null = null, battery: { level: number } | null = null;
let state: TrackerState = { trip: null, gps: 'BUSCANDO', fix: null, pending: 0, ending: false, done: null, lost: null };
const listeners = new Set<() => void>();
const set = (s: Partial<TrackerState>) => { state = { ...state, ...s }; listeners.forEach((f) => f()); };
const save = () => { store.set(KEY, saved && JSON.stringify(saved)); set({ trip: saved && { id: saved.tripId, truckId: saved.truckId }, pending: saved?.queue.length ?? 0, ending: !!saved?.finish }); };

const toFix = ({ coords: c, timestamp }: GeolocationPosition): Fix => ({ lat: c.latitude, lon: c.longitude, accuracyM: c.accuracy, speedMps: c.speed, headingDeg: Number.isFinite(c.heading) ? c.heading : null, altitudeM: c.altitude, at: timestamp });
/** Posición de ahora, para la salida. null = no llegó a tiempo; lanza si no hay permiso. */
export function locate(): Promise<Fix | null> {
  if (previewing) return Promise.reject(new ApiError(403, 'SOLO_LECTURA', READ_ONLY));
  if (!window.isSecureContext || !navigator.geolocation) return Promise.reject(new ApiError(0, 'GPS', 'El GPS solo funciona con la dirección segura (https).'));
  return new Promise((ok, no) => navigator.geolocation.getCurrentPosition((p) => ok(toFix(p)), (e) => (e.code === 1 ? no(new ApiError(0, 'GPS', 'Permití la ubicación para iniciar el viaje.')) : ok(null)), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 }));
}
function onFix(fix: Fix) {
  set({ gps: 'OK', fix });
  if (!saved || saved.finish || !worthKeeping(kept, fix)) return;
  kept = fix;
  const { at, ...p } = fix;
  // La hora sale del reloj del servidor: la del teléfono puede estar mal.
  saved.queue.push({ id: crypto.randomUUID(), seq: ++saved.seq, ...p, deviceTime: new Date(at + api.now() - Date.now()).toISOString(), batteryPct: battery ? Math.round(battery.level * 100) : null });
  save(); void flush();
}
/** Con la pantalla apagada el navegador deja de dar ubicación: se la mantiene prendida. */
const awake = async () => { if (!saved || document.hidden || lock) return; try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { /* no disponible */ } };
const onVisible = () => { if (!document.hidden) { void awake(); void flush(); } };
function run() {
  if (watch === null && navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => onFix(toFix(p)), (e) => set({ gps: e.code === 1 ? 'DENEGADO' : 'SIN_SENAL' }), { enableHighAccuracy: true, maximumAge: 1_000, timeout: 30_000 });
  timer ??= setInterval(() => void flush(), 5_000);
  addEventListener('online', onVisible); document.addEventListener('visibilitychange', onVisible);
  void awake();
  void (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => { battery = b; }).catch(() => undefined);
}
function stop() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  if (timer) clearInterval(timer);
  watch = timer = null; kept = null;
  removeEventListener('online', onVisible); document.removeEventListener('visibilitychange', onVisible);
  void lock?.release().catch(() => undefined);
}
async function flush() {
  if (sending || !saved) return;
  sending = true;
  const mine = saved;
  try {
    while (saved === mine && mine.queue.length) {
      const points = mine.queue.slice(0, BATCH);
      await api.post(`/trips/${mine.tripId}/points`, { deviceId: deviceId(), pending: mine.queue.length - points.length, points });
      const sent = new Set(points.map((p) => p.id));
      mine.queue = mine.queue.filter((p) => !sent.has(p.id));
      if (saved === mine) save();
    }
    if (saved === mine && mine.finish) {
      const done = await api.post<TripDetail>(`/trips/${mine.tripId}/finish`, { deviceId: deviceId(), ...mine.finish });
      saved = null; stop(); save(); set({ done });
    }
  } catch (e) {
    // Otro teléfono tomó el viaje, o la oficina lo cerró: acá ya no hay nada que mandar.
    if (isFinal(e) && saved === mine) { saved = null; stop(); save(); set({ lost: (e as ApiError).message }); }
  } finally { sending = false; }
}

export const tracker = {
  device: deviceId,
  /** Al salir de la sesión: lo guardado queda para cuando se vuelva a entrar. */
  pause() { if (!saved) return; save(); stop(); saved = null; },
  /** Retoma el viaje que estaba siguiendo este teléfono si se recargó la página. */
  resume() { if (saved) return; saved = read(); if (saved) { save(); run(); void flush(); } },
  begin(trip: { id: string; truckId: string }, lastSeq: number, fix: Fix | null) {
    // Repetir la salida del mismo viaje no pierde lo que falta mandar.
    if (saved?.tripId !== trip.id) saved = { tripId: trip.id, truckId: trip.truckId, seq: lastSeq, queue: [], finish: null };
    kept = null; set({ done: null, lost: null, gps: fix ? 'OK' : 'BUSCANDO' }); save(); run();
    if (fix) onFix({ ...fix, at: Date.now() });
  },
  finish(odometerEndKm: number | null) { if (!saved) return; saved.finish = { finishedAt: new Date(api.now()).toISOString(), odometerEndKm }; save(); void flush(); },
  dismiss: () => set({ done: null, lost: null }),
};
export const useTracker = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);
