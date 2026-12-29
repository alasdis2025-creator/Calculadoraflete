// Notificaciones con el teléfono bloqueado: permiso, alta y baja en este equipo.
import { useEffect, useSyncExternalStore } from 'react';
import { ApiError } from './api.ts';
import { previewing } from './preview.ts';
import { api, useMe } from './session.tsx';

export type PushState = 'cargando' | 'activando' | 'activas' | 'apagadas' | 'bloqueadas' | 'instalar' | 'no-disponible';
export interface PushInfo { state: PushState; /** También los viajes, no solo mensajes y avisos. */ trips: boolean }

/** Qué se puede hacer en este equipo. En iPhone solo funciona con la app agregada a la pantalla de inicio. */
export function support(o: { secure: boolean; push: boolean; ios: boolean; standalone: boolean }): 'si' | 'instalar' | 'no' {
  if (!o.secure) return 'no';
  if (o.ios && !o.standalone) return 'instalar';
  return o.push ? 'si' : 'no';
}
export const isIos = (ua: string, touch: number) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
const here = () => support({
  secure: window.isSecureContext && !previewing, push: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  ios: isIos(navigator.userAgent, navigator.maxTouchPoints), standalone: matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
});
export function toBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64url.replaceAll('-', '+').replaceAll('_', '/')), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let info: PushInfo = { state: 'cargando', trips: true };
const listeners = new Set<() => void>();
const set = (x: Partial<PushInfo>) => { info = { ...info, ...x }; listeners.forEach((f) => f()); };
export const usePush = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => info);
export const pushState = () => info.state;

/** Lo que la persona apagó en este equipo queda apagado. */
const OFF = 'alas-fleet-push-apagado';
const off = { get: () => { try { return localStorage.getItem(OFF) === '1'; } catch { return false; } }, set: (v: boolean) => { try { if (v) localStorage.setItem(OFF, '1'); else localStorage.removeItem(OFF); } catch { /* sin almacenamiento */ } } };

const register = () => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready);
async function subscribe(trips?: boolean): Promise<void> {
  const reg = await register(), { publicKey } = await api.get<{ publicKey: string }>('/push/key'), want = toBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Hecha con las claves de otro servidor: no serviría.
  const has = sub?.options.applicationServerKey;
  if (sub && has && !(has.byteLength === want.length && new Uint8Array(has).every((b, i) => b === want[i]))) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  const { endpoint, keys } = sub.toJSON();
  const saved = await api.post<{ trips: boolean }>('/push/subscribe', { endpoint, keys, ...(trips === undefined ? {} : { trips }) });
  set({ state: 'activas', trips: saved.trips });
}
/** Hay que llamarla desde un toque: el navegador recién ahí muestra el pedido de permiso. */
export async function enablePush(trips?: boolean): Promise<void> {
  if (here() !== 'si') return;
  // Con el permiso ya dado no hace falta pedirlo de nuevo.
  const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (p !== 'granted') { set({ state: p === 'denied' ? 'bloqueadas' : 'apagadas' }); return; }
  off.set(false);
  const before = info.state;
  set({ state: 'activando' });
  try { await subscribe(trips); } catch (e) { set({ state: before === 'activas' ? before : 'apagadas' }); throw e instanceof ApiError ? e : new ApiError(0, 'PUSH', 'Este navegador no pudo activar las notificaciones.'); }
}
/** Antes de cerrar la sesión también: el próximo que use el equipo no ve lo de otro. */
async function drop(): Promise<void> {
  // Es el mismo navegador: le sacaría las notificaciones a quien mira.
  if (previewing) return;
  const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
  if (!sub) return;
  await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe();
}
export async function disablePush(): Promise<void> { off.set(true); set({ state: 'apagadas' }); await drop(); }
export const leavePush = () => Promise.race([drop().catch(() => undefined), new Promise<void>((r) => setTimeout(r, 3_000))]);

/** Al entrar: si ya había permiso, este equipo queda a nombre de quien entró. */
export function usePushSync(go: (url: string) => void) {
  const me = useMe(), on = me.can('chat.use');
  useEffect(() => {
    const can = here();
    if (!on || can === 'no') { set({ state: 'no-disponible' }); if (!on && can === 'si') void drop().catch(() => undefined); return; }
    if (can === 'instalar') { set({ state: 'instalar' }); return; }
    if (Notification.permission === 'denied') { set({ state: 'bloqueadas' }); return; }
    if (Notification.permission !== 'granted' || off.get()) { set({ state: 'apagadas' }); return; }
    subscribe().catch(() => set({ state: 'apagadas' }));
  }, [on, me.id]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const f = (e: MessageEvent) => { const url = (e.data as { go?: unknown } | null)?.go; if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) go(url); };
    navigator.serviceWorker.addEventListener('message', f);
    return () => navigator.serviceWorker.removeEventListener('message', f);
  }, [go]);
}
