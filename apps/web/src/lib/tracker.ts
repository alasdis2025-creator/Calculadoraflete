// El teléfono que va en el camión: toma la ubicación, la guarda y la manda. Sin señal se acumula y sale al volver.
import { useSyncExternalStore } from 'react';
import { ApiError, noAnswer } from './api.ts';
import { haversineM, retryDelayS } from '@alas/core/gps';
import { fromError, fromFix, type GpsAnswer } from './gps-ready.ts';
import { app } from './in-app.ts';
import { makeRoom } from './last-seen.ts';
import { previewing, READ_ONLY } from './preview.ts';
import { api, offlineSession } from './session.tsx';
import type { TripDetail } from './types.ts';

export interface Fix { lat: number; lon: number; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; at: number }
export interface QueuedPoint { id: string; seq: number; lat: number; lon: number; deviceTime: string; accuracyM: number | null; speedMps: number | null; headingDeg: number | null; altitudeM: number | null; batteryPct: number | null }
/** Salida hecha sin servidor. Lleva su identificador y su hora: llega una sola vez y con la hora verdadera. */
export interface LateStart { id: string; startedAt: string; [k: string]: unknown }
/** Lo que se muestra del viaje mientras el servidor no lo conoce. */
export interface OwnTrip { startedAt: string; driverId: string; driverName: string | null; truckName: string; destinationName: string | null; destinationLat: number | null; destinationLon: number | null }
interface Saved { start?: LateStart | null; info?: OwnTrip | null; /** Metros medidos por este teléfono. */ m?: number; tripId: string; truckId: string; seq: number; queue: QueuedPoint[]; finish: { finishedAt: string; odometerEndKm: number | null } | null; /** Odómetro de salida, para no aceptar uno menor. */ odometerStartKm?: number | null }
export type GpsPhase = 'BUSCANDO' | 'OK' | 'DENEGADO' | 'SIN_SENAL';
/** Viajes de antes que todavía no llegaron al servidor. */
export interface LateState { trips: number; /** Partes por enviar. */ left: number; /** Se está enviando y el servidor contesta. */ sending: boolean; /** Los que el servidor no aceptó: se prueban de nuevo más tarde. */ stuck: number; why: string | null }
export interface TrackerState { trip: { id: string; truckId: string; info: OwnTrip | null; m: number } | null; late: LateState; /** Terminó sin servidor: quedó guardado y sale solo. */ stored: { name: string | null; m: number } | null; gps: GpsPhase; fix: Fix | null; pending: number; ending: boolean; /** Viaje recién terminado, con sus km. */ done: TripDetail | null; /** Por qué este teléfono dejó de seguir el viaje. */ lost: string | null }

const OLD_KEY = 'alas-fleet-viaje', LOCK = 'alas-fleet-viaje', BEAT_MS = 60_000, DEVICE = 'alas-fleet-equipo', MOVING_MS = 10_000, STILL_MS = 60_000, STILL_M = 15, BATCH = 500, SEND_MS = 20_000;
/** De todas las posiciones que da el teléfono: seguido en marcha, de vez en cuando quieto y nunca una sin precisión. */
export function worthKeeping(last: Fix | null, now: Fix): boolean {
  if (now.accuracyM !== null && now.accuracyM > 200) return false;
  if (!last) return true;
  const wait = now.at - last.at;
  return wait >= STILL_MS || (wait >= MOVING_MS && haversineM(last, now) >= Math.max(STILL_M, (now.accuracyM ?? 0) / 2));
}
/** Un error de red o del servidor se reintenta; un rechazo es definitivo. Solo rechaza el servidor: un «no encontrado» del túnel no borra lo que falta mandar. */
export const isFinal = (e: unknown): boolean => e instanceof ApiError && !noAnswer(e) && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);

const put = (k: string, v: string | null) => { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); };
/** Sin lugar en el equipo, lo que se guardó solo para mirar cede el suyo al recorrido. */
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { put(k, v); } catch { try { makeRoom(); put(k, v); } catch { /* sin espacio: sigue en memoria */ } } } };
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

// ── Lo que quedó de otros viajes, o lo que el servidor no aceptó. Se guarda aparte y se vuelve a intentar; no se borra por un rechazo.
interface Late extends Saved { /** Puntos que el servidor rechazó uno por uno: quedan como constancia, no se reintentan. */ bad: QueuedPoint[]; at: number; /** El servidor no lo aceptó: por qué, y desde cuándo se puede probar de nuevo. */ why?: string | null; after?: number }
const LATE = 'alas-fleet-pendiente', LATE_MS = 30 * 86_400_000;
const lateKey = (who: string, tripId: string) => `${LATE}:${who}:${tripId}`;
const readLate = (key: string): Late | null => { try { return JSON.parse(store.get(key) ?? 'null') as Late | null; } catch { return null; } };
const lateKeys = (who: string) => { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((k) => k.startsWith(`${LATE}:${who}:`)); } catch { return []; } };
function keepLate(who: string | null, s: Saved, bad: QueuedPoint[] = []) {
  if (!who || !(s.start || s.queue.length || s.finish || bad.length)) return;
  const key = lateKey(who, s.tripId), had = readLate(key), ids = new Set(s.queue.map((p) => p.id));
  store.set(key, JSON.stringify({ ...s, queue: [...(had?.queue ?? []).filter((p) => !ids.has(p.id)), ...s.queue].sort((a, z) => a.seq - z.seq), start: s.start ?? had?.start ?? null, finish: s.finish ?? had?.finish ?? null, bad: [...(had?.bad ?? []), ...bad].slice(-2_000), at: Date.now() } satisfies Late));
}
let lateBusy = false, answering = false;
const todo = (l: Late) => !!(l.start || l.queue.length || l.finish);
/** Partes en que sale un viaje: la salida, el recorrido de a tandas y el cierre. */
const parts = (l: Late) => (l.start ? 1 : 0) + Math.ceil(l.queue.length / BATCH) + (l.finish ? 1 : 0);
const bornAt = (l: Late) => l.start?.startedAt ?? l.queue[0]?.deviceTime ?? l.finish?.finishedAt ?? '';
function lateNow(): LateState {
  const all = owner ? lateKeys(owner).flatMap((k) => { const l = readLate(k); return l && todo(l) ? [l] : []; }) : [];
  return { trips: all.length, left: all.reduce((n, l) => n + parts(l), 0), sending: lateBusy && answering, stuck: all.filter((l) => (l.after ?? 0) > Date.now()).length, why: all.find((l) => l.why)?.why ?? null };
}
const tellLate = () => { const next = lateNow(); if (JSON.stringify(next) !== JSON.stringify(state.late)) set({ late: next }); };

/** Cada falla espera más que la anterior, hasta medio minuto: no gasta batería golpeando a un servidor apagado. Al volver la red se prueba en el acto. */
let misses = 0;
const RETRY = { syncRetryBaseS: 4, syncRetryMaxS: 30 };
const rest = () => { holdUntil = Date.now() + retryDelayS(misses++, RETRY, Math.random()) * 1000; };
const heard = () => { misses = 0; };

/** Manda lo que quedó de viajes anteriores, del más viejo al más nuevo. Lo entregado se saca de a tandas: si se corta, sigue desde ahí. */
export async function sendLate(): Promise<void> {
  const who = owner; if (!who || lateBusy || previewing || offlineSession()) return; lateBusy = true; answering = false;
  try {
    const all = lateKeys(who).flatMap((key) => { const l = readLate(key); if (l && Date.now() - l.at <= LATE_MS) return [{ key, l }]; store.set(key, null); return []; });
    for (const { key, l } of all.sort((a, z) => (bornAt(a.l) < bornAt(z.l) ? -1 : 1))) {
      if (!todo(l) || (l.after ?? 0) > Date.now()) continue;
      const put = () => { heard(); answering = true; store.set(key, todo(l) || l.bad.length ? JSON.stringify(l) : null); if (owner === who) tellLate(); };
      try {
        if (l.start) { await api.post('/trips/start', l.start, { timeoutMs: SEND_MS }); l.start = null; l.why = null; put(); }
        while (l.queue.length && owner === who) {
          const points = l.queue.slice(0, BATCH), r = await api.post<Reply>(`/trips/${l.tripId}/points`, { deviceId: deviceId(), pending: l.queue.length - points.length, points }), no = new Set(r?.rejected);
          l.bad.push(...points.filter((p) => no.has(p.id))); l.queue = l.queue.slice(points.length); l.why = null; put();
        }
        if (l.finish && !l.queue.length && owner === who) { await api.post(`/trips/${l.tripId}/finish`, { deviceId: deviceId(), ...l.finish }); l.finish = null; l.why = null; put(); }
      } catch (e) {
        if (owner !== who) return;
        // Uno que no se acepta no frena a los demás: queda marcado y se vuelve a probar en una hora. Sin respuesta, no tiene sentido seguir con los otros.
        if (!isFinal(e)) { rest(); return; }
        if ((e as ApiError).code === 'VIAJE_BORRADO') { store.set(key, null); continue; }
        l.why = (e as ApiError).message; l.after = Date.now() + 3600_000; store.set(key, JSON.stringify(l));
      }
    }
  } finally { lateBusy = false; answering = false; if (owner === who) tellLate(); }
}
interface Reply { status?: string; following?: boolean; rejected?: string[] }

let saved: Saved | null = null, kept: Fix | null = null, watch: number | null = null, timer: ReturnType<typeof setInterval> | null = null, sending = false, beatAt = 0, holdUntil = 0, turn = 0, leave: (() => void) | null = null, lock: WakeLockSentinel | null = null, battery: { level: number } | null = null;
let lateTimer: ReturnType<typeof setInterval> | null = null;
let state: TrackerState = { trip: null, late: { trips: 0, left: 0, sending: false, stuck: 0, why: null }, stored: null, gps: 'BUSCANDO', fix: null, pending: 0, ending: false, done: null, lost: null };
const listeners = new Set<() => void>();
const set = (s: Partial<TrackerState>) => { state = { ...state, ...s }; listeners.forEach((f) => f()); };
const save = () => { if (owner) store.set(keyOf(owner), saved && JSON.stringify(saved)); set({ trip: saved && { id: saved.tripId, truckId: saved.truckId, info: saved.info ?? null, m: saved.m ?? 0 }, late: lateNow(), pending: saved?.queue.length ?? 0, ending: !!saved?.finish }); };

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
  if (kept && (fix.accuracyM ?? 0) <= 50) saved.m = (saved.m ?? 0) + haversineM(kept, fix);
  kept = fix;
  const { at, ...p } = fix;
  // La hora sale del reloj del servidor: la del teléfono puede estar mal.
  saved.queue.push({ id: crypto.randomUUID(), seq: ++saved.seq, ...p, deviceTime: new Date(at + api.now() - Date.now()).toISOString(), batteryPct: battery ? Math.round(battery.level * 100) : null });
  save(); void flush();
}
/** Con la pantalla apagada el navegador deja de dar ubicación: se la mantiene prendida. */
const awake = async () => { if (saved && app) { app.pantalla(true); return; } if (!saved || document.hidden || lock) return; try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch { /* no disponible */ } };
const onVisible = () => { if (!document.hidden) { holdUntil = 0; void awake(); void flush(); void sendLate(); } };
/** Con viajes guardados se intenta solo, aunque no haya ninguno en curso. */
function watchLate(on: boolean) {
  if (lateTimer) clearInterval(lateTimer);
  lateTimer = on ? setInterval(() => { if (state.late.trips && Date.now() >= holdUntil) void sendLate(); }, 5_000) : null;
  if (on) { addEventListener('online', onVisible); document.addEventListener('visibilitychange', onVisible); } else { removeEventListener('online', onVisible); document.removeEventListener('visibilitychange', onVisible); }
}
function run() {
  if (watch === null && navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => onFix(toFix(p)), (e) => set({ gps: e.code === 1 ? 'DENEGADO' : e.code === 2 ? 'SIN_SENAL' : 'BUSCANDO' }), { enableHighAccuracy: true, maximumAge: 1_000, timeout: 30_000 });
  timer ??= setInterval(() => void flush(), 5_000);
  void awake();
  void (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => { battery = b; }).catch(() => undefined);
}
function stop() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  if (timer) clearInterval(timer);
  watch = timer = null; kept = null;
  app?.pantalla(false); void lock?.release().catch(() => undefined);
}
/** Este teléfono deja de seguir: se dice por qué. Lo que no se pudo entregar queda guardado aparte. */
function drop(why: string) { if (saved) keepLate(owner, saved); saved = null; stop(); save(); free(); set({ lost: why }); }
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

/** Ya terminó: no se espera al servidor. Queda guardado, sale solo y el teléfono está libre para otro viaje. */
function putAway(s: Saved) { keepLate(owner, s); saved = null; stop(); save(); free(); set({ stored: { name: s.info?.truckName ?? null, m: s.m ?? 0 } }); }

async function flush() {
  if (sending || !saved || Date.now() < holdUntil) return;
  // Entró sin servidor: hasta que lo confirme no hay con qué enviar. Terminar no espera.
  if (offlineSession()) { if (saved.finish) putAway(saved); return; }
  sending = true;
  const mine = saved;
  try {
    // Salió sin servidor: primero lo de antes, después esta salida y recién ahí el recorrido.
    if (mine.start) {
      await sendLate(); if (saved !== mine) return;
      if (Date.now() < holdUntil) { if (mine.finish) putAway(mine); return; }
      await api.post('/trips/start', mine.start, { timeoutMs: SEND_MS }); heard(); mine.start = null; beatAt = 0; if (saved === mine) save();
    }
    // Sin puntos nuevos también avisa que está conectado: así se distingue un GPS apagado de un teléfono sin internet.
    while (saved === mine && (mine.queue.length || (!mine.finish && Date.now() - beatAt > BEAT_MS))) {
      const points = mine.queue.slice(0, BATCH);
      const r = await api.post<Reply>(`/trips/${mine.tripId}/points`, { deviceId: deviceId(), pending: mine.queue.length - points.length, points }, { timeoutMs: SEND_MS });
      beatAt = Date.now(); heard();
      const sent = new Set(points.map((p) => p.id)), no = new Set(r.rejected);
      if (no.size) keepLate(owner, { ...mine, queue: [], finish: null }, points.filter((p) => no.has(p.id)));
      mine.queue = mine.queue.filter((p) => !sent.has(p.id));
      if (saved === mine) save();
      // Ya entregó todo lo que tenía y no le toca seguir.
      if (saved === mine && r.following === false && !mine.queue.length && !mine.finish) { drop(OVER(r.status ?? '')); return; }
    }
    if (saved === mine && mine.finish) {
      const done = await api.post<TripDetail>(`/trips/${mine.tripId}/finish`, { deviceId: deviceId(), ...mine.finish }, { timeoutMs: SEND_MS });
      saved = null; stop(); save(); free(); set({ done });
    }
  } catch (e) {
    // Sesión vencida: se sigue anotando y se prueba cada minuto, no cada 5 segundos.
    if (e instanceof ApiError && e.status === 401) holdUntil = Date.now() + 60_000;
    else if (!isFinal(e)) {
      rest();
      if (saved === mine && mine.finish) putAway(mine);
    }
    // Un odómetro mal escrito no corta el viaje: se vuelve a pedir.
    if (saved === mine && mine.finish && e instanceof ApiError && e.code === 'ODOMETRO') { mine.finish = null; save(); set({ lost: e.message }); }
    // El servidor no lo acepta más: acá ya no hay nada que mandar.
    else if (isFinal(e) && saved === mine) drop((e as ApiError).message);
  } finally { sending = false; }
}

export const tracker = {
  device: deviceId,
  now: () => state,
  /** El servidor volvió: no se espera al próximo intento. */
  wake() { holdUntil = 0; void sendLate(); void flush(); },
  /** Al salir de la sesión: lo guardado queda para cuando se vuelva a entrar. Si solo venció, el GPS sigue anotando y sale todo al volver a entrar. */
  pause(expired = false) { if (expired && saved) return; if (saved) save(); free(); quiet(); watchLate(false); owner = null; set({ done: null, lost: null, stored: null, late: lateNow() }); },
  /** Retoma el viaje que este usuario estaba siguiendo en este teléfono si se recargó la página. */
  resume(user: string) { if (previewing) return; holdUntil = 0; if (owner === user) { void flush(); void sendLate(); return; } if (owner) this.pause(); owner = user; watchLate(true); tellLate(); void sendLate(); if (store.get(keyOf(user)) || store.get(OLD_KEY)) wait(); },
  begin(trip: { id: string; truckId: string; odometerStartKm?: number | string | null }, lastSeq: number, fix: Fix | null, own?: { info: OwnTrip; /** Salió sin servidor. */ start: LateStart | null }) {
    // Repetir la salida del mismo viaje, o seguirlo desde otra pestaña, no pierde lo que falta mandar.
    saved ??= read();
    if (saved && saved.tripId !== trip.id) { keepLate(owner, saved); void sendLate(); }
    if (saved?.tripId !== trip.id) saved = { tripId: trip.id, truckId: trip.truckId, seq: lastSeq, queue: [], finish: null, start: own?.start ?? null, info: own?.info ?? null, m: 0 };
    saved.seq = Math.max(saved.seq, lastSeq); saved.odometerStartKm = trip.odometerStartKm == null ? null : Number(trip.odometerStartKm); beatAt = Date.now();
    alone(true, () => {});
    kept = null; set({ done: null, lost: null, stored: null, gps: fix ? 'OK' : 'BUSCANDO' }); save(); run();
    if (fix) onFix({ ...fix, at: Date.now() });
  },
  /** Odómetro con el que salió. */
  startKm: () => saved?.odometerStartKm ?? null,
  finish(odometerEndKm: number | null) { if (!saved) return; saved.finish = { finishedAt: new Date(api.now()).toISOString(), odometerEndKm }; holdUntil = 0; save(); void flush(); },
  /** Vuelve a pedir la ubicación. false = el navegador la tiene bloqueada y ya no pregunta. */
  async retry(): Promise<boolean> {
    if (watch !== null) navigator.geolocation?.clearWatch(watch);
    watch = null; set({ gps: 'BUSCANDO' });
    const blocked = await navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'denied', () => false);
    if (saved) run();
    if (blocked) set({ gps: 'DENEGADO' });
    return !blocked;
  },
  dismiss: () => set({ done: null, lost: null, stored: null }),
};
export const useTracker = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);
