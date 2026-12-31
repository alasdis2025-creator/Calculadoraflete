// Lo último que se vio queda en el equipo: sin servidor las pantallas abren con eso. Sin importes ni usuarios.
import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient } from '@tanstack/react-query';
import { app } from './in-app.ts';
import { isSeenKey, keepSeen } from './offline-login.ts';
import type { Me } from './types.ts';

export const LAST_SEEN = 'alas-fleet-ultimo';
const DAY = 86_400_000, KEEP_MS = 7 * DAY, EVERY_MS = 4_000, MAX = 1_200_000;
const LISTS = ['providers', 'trucks', 'drivers', 'places', 'routes', 'assignments'], KEYS = ['live', 'live-tracks', 'start-options', 'account'];
/** Solo lo que hace falta para trabajar en el mapa. */
export const worthSeeing = (key: readonly unknown[]): boolean => (key[0] === 'catalog' ? key.length === 2 && LISTS.includes(String(key[1])) : key.length === 1 && KEYS.includes(String(key[0])));

interface Box { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
/** Donde vive la sesión: la de la oficina se va al cerrar la pestaña, y lo que vio también. */
const boxOf = (user: Me): Box | null => { try { return user.role === 'PROVEEDOR' || app ? localStorage : sessionStorage; } catch { return null; } };
/** Con otra versión del panel los datos pueden tener otra forma: no se usan. */
const build = () => document.querySelector<HTMLScriptElement>('script[type=module]')?.src ?? '';

export function restore(client: QueryClient, user: Me, box = boxOf(user), version = build(), now = Date.now()): void {
  for (const k of [...KEYS, 'catalog']) client.setQueryDefaults([k], { gcTime: DAY });
  try {
    const s = JSON.parse(box?.getItem(LAST_SEEN) ?? 'null') as { user: string; version: string; at: number; state: DehydratedState } | null;
    if (s && s.user === user.id && s.version === version && now - s.at < KEEP_MS) hydrate(client, s.state, { defaultOptions: { queries: { gcTime: DAY } } });
  } catch { /* ilegible: se arranca sin nada, como antes */ }
}
export function remember(client: QueryClient, user: Me, box = boxOf(user), version = build(), now = Date.now()): void {
  const state = dehydrate(client, { shouldDehydrateMutation: () => false, shouldDehydrateQuery: (q: Query) => q.state.data !== undefined && worthSeeing(q.queryKey) });
  // Una consulta que falló conserva su dato: al abrir vale como bueno y viejo, no como error.
  for (const q of state.queries) q.state = { ...q.state, status: 'success', error: null, fetchStatus: 'idle', fetchFailureCount: 0, fetchFailureReason: null };
  const text = JSON.stringify({ user: user.id, version, at: now, state });
  // El lugar del equipo es primero para los recorridos sin enviar.
  try { if (text.length <= MAX) { box?.setItem(LAST_SEEN, text); if (user.username) void keepSeen(user.username, text); } } catch { /* sin espacio */ }
}
/** Lo que vio antes, ya descifrado con su contraseña. */
export function recall(user: Me, text: string | null, box = boxOf(user)): void { try { if (text) box?.setItem(LAST_SEEN, text); } catch { /* sin espacio */ } }
/** Para darle lugar a un recorrido. */
export function makeRoom(): void { try { localStorage.removeItem(LAST_SEEN); for (const k of Object.keys(localStorage)) if (isSeenKey(k)) localStorage.removeItem(k); } catch { /* sin almacenamiento */ } }
export function forget(): void { for (const b of [() => localStorage, () => sessionStorage]) try { b().removeItem(LAST_SEEN); } catch { /* sin almacenamiento */ } }

/** Guarda cada tanto mientras se usa. Devuelve cómo parar. */
export function keepSeeing(client: QueryClient, user: Me, active: () => boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => { timer = null; if (active()) remember(client, user); };
  const off = client.getQueryCache().subscribe((e) => { if (e.type === 'updated' && e.action.type === 'success' && worthSeeing(e.query.queryKey)) timer ??= setTimeout(save, EVERY_MS); });
  return () => { off(); if (timer) clearTimeout(timer); };
}
