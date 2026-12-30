// El teléfono que va en el camión: toma la ubicación, la guarda y la manda. Sin señal se acumula y sale al volver.
import { useSyncExternalStore } from 'react';
import { ApiError, noAnswer } from './api.ts';
import { haversineM } from '@alas/core/gps';
import { fromError, fromFix, type GpsAnswer } from './gps-ready.ts';
import { previewing, READ_ONLY } from './preview.ts';
import { api } from './session.tsx';
import type { TripDetail } from './types.ts';

export interface Fix { lat: number; lon: number; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; at: number }
export interface QueuedPoint { id: string; seq: number; lat: number; lon: number; deviceTime: string; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; batteryPct: number | null }
interface Saved { tripId: string; truckId: string; seq: number; queue: QueuedPoint[]; finish: { finishedAt: string; odometerEndKm: number | null } | null; /** Odómetro de salida, para no aceptar uno menor. */ odometerStartKm?: number | null }
export type GpsPhase = 'BUSCANDO' | 'OK' | 'DENEGADO' | 'SIN_SENAL';
export interface TrackerState { trip: { id: string; truckId: string } | null; gps: GpsPhase; fix: Fix | null; pending: number; ending: boolean; /** Viaje recién terminado, con sus km. */ done: TripDetail | null; /** Por qué este teléfono dejó de seguir el viaje. */ lost: string | null }

const OLD_KEY = 'alas-fleet-viaje', LOCK = 'alas-fleet-viaje', BEAT_MS = 60_000, DEVICE = 'alas-fleet-equipo', MOVING_MS = 10_000, STILL_MS = 60_000, STILL_M = 15, BATCH = 500;
/** De todas las posiciones que da el teléfono: seguido en marcha, de vez en cuando quieto y nunca una sin precisión. */
export function worthKeeping(last: Fix | null, now: Fix): boolean {
  if (now.accuracyM !== null && now.accuracyM > 200) return false;
  if (!last) return true;
  const wait = now.at - last.at;
  return wait >= STILL_MS || (wait >= MOVING_MS && haversineM(last, now) >= Math.max(STILL_M, (now.accuracyM ?? 0) / 2));
}
/** Un error de red o del servidor se reintenta; un rechazo es definitivo. Solo rechaza el servidor: un «no encontrado» del túnel no borra lo que falta mandar. */
export const isFinal = (e: unknown): boolean => e instanceof ApiError && !noAnswer(e) && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* sin espacio: sigue en memoria */ } } };
let memoryId: string | null = null;
/** Identifica a este teléfono, no a la persona: varios comparten el usuario del proveedor. */
export function deviceId(): string {
  let id = store.get(DEVICE) ?? memoryId;
  if (!id) { id = crypto.randomUUID(); memoryId = id; store.set(DEVICE, id); }
  return id;
}
/** De quién es lo guardado: en un mismo teléfono pueden entrar dos proveedores, y uno no puede borrar lo que el otro no mandó. */
let owner: string | null = null;
const keyOf = (id: string) => `${OLD_KEY}:${id}`;
function read(): Saved | null {
  if (!owner) return null;
  try {
    const old = store.get(OLD_KEY); // de una versión anterior, sin dueño
    if (old && !store.get(keyOf(owner))) store.set(keyOf(owner), old);
    store.set(OLD_KEY, null);
    return JSON.parse(store.get(keyOf(owner)) ?? 'null') as Saved | null;
  } catch { return null; }
}

let saved: Saved | null = null, kept: Fix | null = null, watch: number | null = null, timer: ReturnType<typeof setInterval> | null = null, sending = false, beatAt = 0, turn = 0, leave: (() => void) | null = null, lock: WakeLockSentinel | null = null, battery: { level: number } | null = null;
let state: TrackerState = { trip: null, gps: 'BUSCANDO', fix: null, pending: 0, ending: false, done: null, lost: null };
const listeners = new Set<() => void>();
const set = (s: Partial<TrackerState>) => { state = { ...state, ...s }; listeners.forEach((f) => f()); };
const save = () => { if (owner) store.set(keyOf(owner), saved && JSON.stringify(saved)); set({ trip: saved && { id: saved.tripId, truckId: saved.truckId }, pending: saved?.queue.length ?? 0, ending: !!saved?.finish }); };

const toFix = ({ coords: c, timestamp }: GeolocationPosition): Fix => ({ lat: c.latitude, lon: c.longitude, accuracyM: c.accuracy, speedMps: c.speed, headingDeg: Number.isFinite(c.heading) ? c.heading : null, altitudeM: c.altitude, at: timestamp });
/** El GPS antes de salir: la posición de ahora, o qué falta para tenerla. */
export function locate(): Promise<GpsAnswer> {
  if (previewing) return Promise.reject(new ApiError(403, 'SOLO_LECTURA', READ_ONLY));
  if (!window.isSecureContext || !navigator.geolocation) return Promise.reject(new ApiError(0, 'GPS', 'El GPS solo funciona con la dirección segura (https).'));
  return new Promise((ok) => navigator.geolocation.getCurrentPosition((p) => ok(fromFix(toFix(p))), (e) => ok(fromError(e.code)), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 }));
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
  if (watch === null && navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => onFix(toFix(p)), (e) => set({ gps: e.code === 1 ? 'DENEGADO' : e.code === 2 ? 'SIN_SENAL' : 'BUSCANDO' }), { enableHighAccuracy: true, maximumAge: 1_000, timeout: 30_000 });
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
/** Este teléfono deja de seguir: se dice por qué. */
function drop(why: string) { saved = null; stop(); save(); free(); set({ lost: why }); }
const OVER = (status: string) => (status === 'EN_CURSO' ? 'Otro teléfono sigue este viaje' : status === 'ANULADO' ? 'La oficina anuló el viaje' : 'La oficina cerró el viaje');

/**
 * Con dos pestañas, o la app instalada y el navegador, sigue el viaje una sola: si no, las dos graban lo mismo y se pisan lo guardado.
 * La que inicia se lo queda; la otra lo suelta y retoma si la primera se cierra.
 */
function alone(steal: boolean, go: () => void) {
  const me = ++turn, locks = globalThis.navigator?.locks;
  if (!locks) { go(); return; }
  void locks.request(LOCK, steal ? { steal: true } : {}, () => { if (me !== turn) return; go(); if (me !== turn) return; return new Promise<void>((done) => { leave = done; }); })
    .catch(() => { if (me !== turn) return; leave = null; quiet(); if (owner) wait(); });
}
function free() { turn++; leave?.(); leave = null; }
/** Deja de seguir sin tocar lo guardado. */
function quiet() { stop(); saved = null; set({ trip: null, pending: 0, ending: false, fix: null, gps: 'BUSCANDO' }); }
function wait() { alone(false, () => { if (saved) return; saved = read(); if (saved) { save(); run(); void flush(); } else free(); }); }

/** Lo que quedó de otro viaje al empezar uno nuevo: se manda igual, no se pierde. */
async function settle(old: Saved) {
  try {
    for (let i = 0; i < old.queue.length; i += BATCH) await api.post(`/trips/${old.tripId}/points`, { deviceId: deviceId(), pending: Math.max(0, old.queue.length - i - BATCH), points: old.queue.slice(i, i + BATCH) });
    if (old.finish) await api.post(`/trips/${old.tripId}/finish`, { deviceId: deviceId(), ...old.finish });
  } catch { /* el viaje viejo ya no lo acepta */ }
}

async function flush() {
  if (sending || !saved) return;
  sending = true;
  const mine = saved;
  try {
    // Sin puntos nuevos también avisa que está conectado: así se distingue un GPS apagado de un teléfono sin internet.
    while (saved === mine && (mine.queue.length || (!mine.finish && Date.now() - beatAt > BEAT_MS))) {
      const points = mine.queue.slice(0, BATCH);
      const r = await api.post<{ status?: string; following?: boolean }>(`/trips/${mine.tripId}/points`, { deviceId: deviceId(), pending: mine.queue.length - points.length, points });
      beatAt = Date.now();
      const sent = new Set(points.map((p) => p.id));
      mine.queue = mine.queue.filter((p) => !sent.has(p.id));
      if (saved === mine) save();
      // Ya entregó todo lo que tenía y no le toca seguir.
      if (saved === mine && r.following === false && !mine.queue.length && !mine.finish) { drop(OVER(r.status ?? '')); return; }
    }
    if (saved === mine && mine.finish) {
      const done = await api.post<TripDetail>(`/trips/${mine.tripId}/finish`, { deviceId: deviceId(), ...mine.finish });
      saved = null; stop(); save(); free(); set({ done });
    }
  } catch (e) {
    // Un odómetro mal escrito no corta el viaje: se vuelve a pedir.
    if (saved === mine && mine.finish && e instanceof ApiError && e.code === 'ODOMETRO') { mine.finish = null; save(); set({ lost: e.message }); }
    // El servidor no lo acepta más: acá ya no hay nada que mandar.
    else if (isFinal(e) && saved === mine) drop((e as ApiError).message);
  } finally { sending = false; }
}

export const tracker = {
  device: deviceId,
  /** Al salir de la sesión: lo guardado queda para cuando se vuelva a entrar. */
  pause() { if (saved) save(); free(); quiet(); owner = null; set({ done: null, lost: null }); },
  /** Retoma el viaje que este usuario estaba siguiendo en este teléfono si se recargó la página. */
  resume(user: string) { if (previewing || owner === user) return; owner = user; if (store.get(keyOf(user)) || store.get(OLD_KEY)) wait(); },
  begin(trip: { id: string; truckId: string; odometerStartKm?: number | string | null }, lastSeq: number, fix: Fix | null) {
    // Repetir la salida del mismo viaje, o seguirlo desde otra pestaña, no pierde lo que falta mandar.
    saved ??= read();
    if (saved && saved.tripId !== trip.id) void settle(saved);
    if (saved?.tripId !== trip.id) saved = { tripId: trip.id, truckId: trip.truckId, seq: lastSeq, queue: [], finish: null };
    saved.seq = Math.max(saved.seq, lastSeq); saved.odometerStartKm = trip.odometerStartKm == null ? null : Number(trip.odometerStartKm); beatAt = Date.now();
    alone(true, () => {});
    kept = null; set({ done: null, lost: null, gps: fix ? 'OK' : 'BUSCANDO' }); save(); run();
    if (fix) onFix({ ...fix, at: Date.now() });
  },
  /** Odómetro con el que salió. */
  startKm: () => saved?.odometerStartKm ?? null,
  finish(odometerEndKm: number | null) { if (!saved) return; saved.finish = { finishedAt: new Date(api.now()).toISOString(), odometerEndKm }; save(); void flush(); },
  /** Vuelve a pedir la ubicación. false = el navegador la tiene bloqueada y ya no pregunta. */
  async retry(): Promise<boolean> {
    if (watch !== null) navigator.geolocation?.clearWatch(watch);
    watch = null; set({ gps: 'BUSCANDO' });
    const blocked = await navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'denied', () => false);
    if (saved) run();
    if (blocked) set({ gps: 'DENEGADO' });
    return !blocked;
  },
  dismiss: () => set({ done: null, lost: null }),
};
export const useTracker = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);
