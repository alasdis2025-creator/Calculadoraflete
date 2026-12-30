import { createContext, use, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createApi } from './api.ts';
import { can, type Action } from './perms.ts';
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
let current = previewSession ?? read();
let expired = false;
const listeners = new Set<() => void>();
function set(s: Session | null, wasExpired = false) {
  current = s;
  expired = wasExpired;
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); if (s) (s.user.role === 'PROVEEDOR' ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento: la sesión vive en memoria */ }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const CLOCK = 'alas-fleet-reloj';
const clock = { get: () => { try { return Number(localStorage.getItem(CLOCK)) || 0; } catch { return 0; } }, set: (ms: number) => { try { if (ms) localStorage.setItem(CLOCK, String(Math.round(ms))); else localStorage.removeItem(CLOCK); } catch { /* sin almacenamiento */ } } };
export const api = createApi({ clock, getToken: () => current?.token ?? null, onUnauthorized: () => { if (!current) return; set(null, true); if (previewing) previewEnded(); }, readOnly: previewing ? READ_ONLY : undefined });
/** `ready`: lo que la pantalla de ingreso hace con la sesión ya aceptada, antes de dar paso al panel. */
export async function login(username: string, password: string, ready?: (s: Session) => Promise<void>) {
  const s = await api.post<Session>('/auth/login', { username: username.trim(), password });
  await ready?.(s);
  set(s);
}
export async function logout() {
  if (previewing) return;
  // Primero se avisa al servidor (usa el token); si no hay red, igual se cierra acá.
  try { await api.post('/auth/logout'); } catch { /* sin red */ }
  set(null);
}
/** Lo que cambió del usuario o de los parámetros desde que entró. Sin red queda lo que había. */
export async function refreshMe() {
  if (previewing || !current) return;
  const was = current;
  try { const user = await api.get<Me>('/auth/me'); if (current === was && JSON.stringify({ ...was.user, ...user }) !== JSON.stringify(was.user)) set({ ...was, user: { ...was.user, ...user } }); } catch { /* sin red */ }
}
export const useSession = () => useSyncExternalStore(subscribe, () => current);
export const sessionExpired = () => expired;

const MeContext = createContext<Me | null>(null);
export const MeProvider = ({ user, children }: { user: Me; children: ReactNode }) => <MeContext value={user}>{children}</MeContext>;
export function useMe() {
  const me = use(MeContext);
  if (!me) throw new Error('useMe fuera de la sesión');
  return useMemo(() => ({ ...me, can: (a: Action) => can(me.role, a) }), [me]);
}
