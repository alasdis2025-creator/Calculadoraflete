// Conversaciones con la oficina. Lo que se escribe sin señal queda guardado y sale al volver.
import { useEffect, useSyncExternalStore } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { ApiError } from './api.ts';
import { api, useMe } from './session.tsx';
import { isFinal, type Fix } from './tracker.ts';
import { km } from './format.ts';
import type { AutoMessage, ChatRow, Message, MessageKind, ReportKind, Thread } from './types.ts';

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
  // Un aviso trae su respuesta automática: que aparezca enseguida.
  if (m.kind !== 'TEXTO') void client?.invalidateQueries({ queryKey: ['chat', m.providerId] });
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

// ───────── Automáticos ─────────
export type Entry<M> = { at: string; m: M; auto?: undefined } | { at: string; auto: AutoMessage; m?: undefined };
/** Cada automático en su momento, sin cambiar el orden de los mensajes: uno escrito sin señal pudo llegar después. */
export function weave<M extends { sentAt: string }>(messages: readonly M[], autos: readonly AutoMessage[]): Entry<M>[] {
  const rest = [...autos].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), out: Entry<M>[] = [];
  let i = 0;
  const until = (t: number) => { for (; i < rest.length && Date.parse(rest[i]!.at) < t; i++) out.push({ at: rest[i]!.at, auto: rest[i]! }); };
  for (const m of messages) { until(Date.parse(m.sentAt)); out.push({ at: m.sentAt, m }); }
  until(Infinity);
  return out;
}
const SOLVED: Record<ReportKind, string> = { ACCIDENTE: 'Accidente resuelto', AVERIA: 'Avería resuelta', DEMORA: 'Demora resuelta', OTRO: 'Aviso resuelto' };
export function tellAuto(a: AutoMessage): { text: string; detail: string } {
  const it = (text: string, detail = '') => ({ text: [a.plate, text].filter(Boolean).join(' '), detail });
  switch (a.kind) {
    case 'INICIO': return it('inició viaje', a.destination ? `Hacia ${a.destination}` : '');
    case 'PARADA': return it('hizo una parada larga');
    case 'LLEGADA': return it('llegó a destino', a.destination ?? '');
    case 'FIN': return it('finalizó viaje', a.distanceM === null ? '' : km(a.distanceM));
    case 'RESUELTO': return { text: SOLVED[a.sub ?? 'OTRO'], detail: a.plate ?? '' };
    case 'RECIBIDO': return { text: a.sub === 'ACCIDENTE' ? 'Recibimos tu aviso. Si hay heridos, llamá al 911.' : 'Recibimos tu aviso. Ya le llegó a la oficina.', detail: '' };
  }
}
/** Respuestas de un toque según el momento. No repite lo último que se dijo. */
export function quickReplies(o: { office: boolean; onTrip: boolean; last: { mine: boolean; kind: MessageKind; body: string } | undefined }): string[] {
  const report = o.last && !o.last.mine && o.last.kind !== 'TEXTO';
  const all = o.office ? (report ? ['¿Están bien?', '¿Necesitás grúa?', 'Llamanos'] : o.onTrip ? ['¿Por dónde vas?', '¿Cuánto falta?', 'Llamanos'] : ['Buen día', '¿Hay camión libre?', 'Llamanos'])
    : o.onTrip ? ['Recibido', 'En camino', 'Ya llegué', 'Hay tráfico'] : ['Recibido', 'Camión libre', '¿Hay viaje hoy?'];
  return all.filter((t) => !(o.last?.mine && o.last.body === t));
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
