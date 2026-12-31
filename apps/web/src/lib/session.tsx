import { createContext, use, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { ApiError, createApi, noAnswer } from './api.ts';
import { can, type Action } from './perms.ts';
import { forget, recall } from './last-seen.ts';
import { app, appSecret, appSession, toBase64 } from './in-app.ts';
import { link } from './link.ts';
import { closeVault, enroll, enterOffline, revoke } from './offline-login.ts';
import { previewEnded, previewing, previewSession, READ_ONLY } from './preview.ts';
import type { Me, Session } from './types.ts';

// sessionStorage: en una computadora compartida la sesión se va al cerrar la pestaña.
// La del proveedor queda en el teléfono: si se cierra el navegador en pleno viaje, al volver sigue adentro.
const KEY = 'alas-fleet-sesion';
function read(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? 'null') as Session | null;
    return s && Date.parse(s.expiresAt) > Date.now() ? s : null;
  } catch { return null; }
}
let current = previewSession ?? (app ? appSession() : read());
let expired = false;
const listeners = new Set<() => void>();
function set(s: Session | null, wasExpired = false) {
  current = s;
  expired = wasExpired;
  if (!s) { forget(); closeVault(); secret = null; }
  // En la app la guarda el teléfono, cifrada.
  if (app) app.cambio(s ? JSON.stringify(s) : '', wasExpired);
  else try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); if (s) (s.user.role === 'PROVEEDOR' ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento: la sesión vive en memoria */ }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const CLOCK = 'alas-fleet-reloj';
const clock = { get: () => { try { return Number(localStorage.getItem(CLOCK)) || 0; } catch { return 0; } }, set: (ms: number) => { try { if (ms) localStorage.setItem(CLOCK, String(Math.round(ms))); else localStorage.removeItem(CLOCK); } catch { /* sin almacenamiento */ } } };
export const api = createApi({ clock, onAnswer: link.heard, awaiting: () => !!current?.offline, getToken: () => current?.token || null, onUnauthorized: () => { if (!current) return; set(null, true); if (previewing) previewEnded(); }, readOnly: previewing ? READ_ONLY : undefined, ...(app ? { save: saveInApp } : {}) });
async function saveInApp(file: Blob, name: string) {
  const how = app!.guardar(name, file.type.split(';')[0] || 'application/octet-stream', await toBase64(file));
  if (!how) throw new ApiError(0, 'ARCHIVO', 'No se pudo guardar. Probá de nuevo.');
}
/** Recién entró por la app: con su contraseña queda listo para abrir sin servidor. Antes de dibujar, para ver lo último guardado. */
export async function enterFromApp(): Promise<void> {
  const k = appSecret(); if (!k || !current) return;
  if (!current.offline) { void enroll(k.username, k.password, current.user); return; }
  secret = k;
  const had = await enterOffline(k.username, k.password); if (had.ok) recall(had.user, had.seen);
}
/** `ready`: lo que la pantalla de ingreso hace con la sesión ya aceptada, antes de dar paso al panel. */
export async function login(username: string, password: string, ready?: (s: Session) => Promise<void>) {
  let s: Session;
  try { s = await api.post<Session>('/auth/login', { username: username.trim(), password }, { timeoutMs: 10_000 }); } catch (e) {
    if (e instanceof ApiError && e.code === 'CREDENCIALES') { if (await opens(username, password)) revoke(username); }
    if (previewing || !noAnswer(e)) throw e;
    const had = await enterOffline(username, password);
    if (!had.ok) throw had.why === 'CLAVE' ? new ApiError(401, 'CREDENCIALES', 'Usuario o contraseña incorrectos.') : new ApiError(0, 'SIN_RED', 'La primera vez en este equipo hace falta conexión.');
    recall(had.user, had.seen);
    s = { token: '', offline: true, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), user: had.user };
    await ready?.(s);
    secret = { username, password }; set(s);
    return;
  }
  if (!previewing) void enroll(username, password, s.user);
  await ready?.(s);
  set(s);
}
/** Para confirmarse con el servidor cuando vuelva. Solo en memoria: al recargar se pide de nuevo. */
let secret: { username: string; password: string } | null = null, confirming: Promise<boolean> | null = null;
/** La misma contraseña abría la copia de este equipo, y el servidor ya no la acepta. */
const opens = (u: string, p: string) => enterOffline(u, p).then((r) => r.ok, () => false);
/** Volvió el servidor: quien entró sin él se confirma sin tener que hacer nada. false = todavía no puede enviar. */
export const offlineSession = () => !!current?.offline;
export function confirmSession(): Promise<boolean> {
  if (!current?.offline) return Promise.resolve(!!current);
  confirming ??= (async () => {
    const was = current!;
    if (!secret) { set(null, true); return false; }
    try {
      const s = await api.post<Session>('/auth/login', { username: secret.username.trim(), password: secret.password }, { timeoutMs: 10_000 });
      if (current !== was) return false;
      await enroll(secret.username, secret.password, s.user); secret = null; set(s); return true;
    } catch (e) {
      // Cambió la contraseña o le quitaron el acceso. Sus viajes quedan guardados.
      if (secret && !noAnswer(e) && e instanceof ApiError && [401, 403].includes(e.status) && current === was) { revoke(secret.username); set(null, true); }
      return false;
    }
  })().finally(() => { confirming = null; });
  return confirming;
}
export async function logout() {
  if (previewing) return;
  // Primero se avisa al servidor (usa el token); si no hay red, igual se cierra acá.
  if (!current?.offline) try { await api.post('/auth/logout', {}, { timeoutMs: 6_000 }); } catch { /* sin red */ }
  set(null);
}
/** Lo que cambió del usuario o de los parámetros desde que entró. Sin red queda lo que había. */
export async function refreshMe() {
  if (previewing || !current || current.offline) return;
  const was = current;
  try { const user = await api.get<Me>('/auth/me'); if (current === was && JSON.stringify({ ...was.user, ...user }) !== JSON.stringify(was.user)) set({ ...was, user: { ...was.user, ...user } }); } catch { /* sin red */ }
}
export const useSession = () => useSyncExternalStore(subscribe, () => current);
export const sessionExpired = () => expired;
export const currentUser = () => current?.user.id ?? null;

const MeContext = createContext<Me | null>(null);
export const MeProvider = ({ user, children }: { user: Me; children: ReactNode }) => <MeContext value={user}>{children}</MeContext>;
export function useMe() {
  const me = use(MeContext);
  if (!me) throw new Error('useMe fuera de la sesión');
  return useMemo(() => ({ ...me, can: (a: Action) => can(me.role, a) }), [me]);
}
