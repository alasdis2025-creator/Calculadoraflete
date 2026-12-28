// Conversaciones con la oficina. Lo que se escribe sin señal queda guardado y sale al volver.
import { useEffect, useSyncExternalStore } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { ApiError } from './api.ts';
import { api, useMe } from './session.tsx';
import { isFinal, type Fix } from './tracker.ts';
import type { ChatRow, Message, MessageKind, Thread } from './types.ts';

export interface Draft { id: string; providerId: string; kind: MessageKind; body: string; tripId: string | null; lat: number | null; lon: number | null; sentAt: string; /** Rechazado por la API: no se reintenta solo. */ error?: string }
interface Storage2 { get: (k: string) => string | null; set: (k: string, v: string) => void }
const disk: Storage2 = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin espacio: queda en memoria */ } } };

/** Cola de envío de una persona. Sale de a uno y en orden; el mismo identificador hace que repetir no duplique. */
export function createOutbox(deps: { send: (d: Draft) => Promise<Message>; onSent: (m: Message) => void; store?: Storage2 }) {
  const store = deps.store ?? disk, listeners = new Set<() => void>();
  let owner: string | null = null, items: Draft[] = [], busy = false;
  const key = () => `alas-fleet-mensajes:${owner}`;
  const put = (next: Draft[]) => { items = next; if (owner) store.set(key(), JSON.stringify(items)); listeners.forEach((f) => f()); };
  const read = (): Draft[] => { try { return JSON.parse(store.get(key()) ?? '[]') as Draft[]; } catch { return []; } };
  async function flush(): Promise<void> {
    if (busy || !owner) return;
    busy = true;
    const mine = owner;
    try {
      for (let d; owner === mine && (d = items.find((x) => !x.error)); ) {
        try {
          const sent = await deps.send(d);
          if (owner !== mine) return;
          deps.onSent(sent); put(items.filter((x) => x.id !== d!.id));
        } catch (e) {
          if (owner !== mine || !isFinal(e)) return;
          put(items.map((x) => (x.id === d!.id ? { ...x, error: (e as ApiError).message } : x)));
        }
      }
    } finally { busy = false; }
  }
  return {
    flush, items: () => items, subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
    /** Cada persona manda lo suyo, aunque compartan la computadora. */
    open(userId: string | null) { if (owner === userId) return; owner = userId; items = userId ? read() : []; listeners.forEach((f) => f()); void flush(); },
    add(d: Draft) { put([...items, d]); void flush(); },
    retry(id: string) { put(items.map((x) => { if (x.id !== id) return x; const { error: _, ...d } = x; return d; })); void flush(); },
    drop(id: string) { put(items.filter((x) => x.id !== id)); },
  };
}

let client: QueryClient | null = null;
/** Lo recién enviado entra en la conversación sin esperar la próxima consulta. */
function add(m: Message) {
  client?.setQueryData<InfiniteData<Thread, string | null>>(['chat', m.providerId], (old) => old && { ...old, pages: old.pages.map((p, i) => (i || p.items.some((x) => x.id === m.id) ? p : { ...p, items: [...p.items, m] })) });
  void client?.invalidateQueries({ queryKey: ['chats'] });
}
export const outbox = createOutbox({ send: ({ providerId, error: _, ...b }) => api.post<Message>(`/chats/${providerId}/messages`, b), onSent: add });
export const useOutbox = () => useSyncExternalStore(outbox.subscribe, outbox.items);
/** Mientras haya sesión: manda lo pendiente cada tanto y al volver la conexión. */
export function useOutboxRunner() {
  const me = useMe(), qc = useQueryClient(), on = me.can('chat.use');
  useEffect(() => {
    if (!on) return;
    client = qc; outbox.open(me.id);
    const go = () => { void outbox.flush(); }, t = setInterval(go, 5_000);
    addEventListener('online', go);
    return () => { clearInterval(t); removeEventListener('online', go); outbox.open(null); };
  }, [on, me.id, qc]);
}

export const useChats = () => { const on = useMe().can('chat.use'); return useQuery({ queryKey: ['chats'], enabled: on, refetchInterval: 8_000, queryFn: ({ signal }) => api.get<{ items: ChatRow[] }>('/chats', undefined, signal).then((r) => r.items) }); };
export function useThread(providerId: string) {
  return useInfiniteQuery({
    queryKey: ['chat', providerId], initialPageParam: null as string | null, refetchInterval: 4_000, staleTime: 0,
    queryFn: ({ pageParam, signal }) => api.get<Thread>(`/chats/${providerId}/messages`, { limit: 40, before: pageParam }, signal), getNextPageParam: (p) => p.nextCursor,
  });
}

// ───────── Ventana ─────────
export type ChatView = { open: false } | { open: true; providerId: string | null };
let view: ChatView = { open: false };
const viewers = new Set<() => void>();
const show = (v: ChatView) => { view = v; viewers.forEach((f) => f()); };
/** Sin proveedor: la lista de conversaciones. */
export const openChat = (providerId: string | null = null) => show({ open: true, providerId });
export const closeChat = () => show({ open: false });
export const useChatView = () => useSyncExternalStore((f) => { viewers.add(f); return () => { viewers.delete(f); }; }, () => view);

/** Una posición de hace más de dos minutos ya no dice dónde pasó. */
export const freshFix = (fix: Fix | null, now: number): Fix | null => (fix && now - fix.at < 120_000 ? fix : null);
