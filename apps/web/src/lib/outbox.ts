// Cola de envío de una persona: lo que se hizo sin conexión queda en el equipo y sale al volver.
import type { ApiError } from './api.ts';
import { isFinal } from './tracker.ts';

interface Store { get: (k: string) => string | null; set: (k: string, v: string) => void }
const disk: Store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin espacio: queda en memoria */ } } };

/** Sale de a uno y en orden; el mismo identificador hace que repetir no duplique. */
export function createOutbox<D extends { id: string; /** Rechazado por la API: no se reintenta solo. */ error?: string }, R>(deps: { /** Dónde se guarda. */ name?: string; send: (d: D) => Promise<R>; onSent: (r: R) => void; store?: Store }) {
  const store = deps.store ?? disk, listeners = new Set<() => void>();
  let owner: string | null = null, items: D[] = [], busy = false;
  const key = () => `alas-fleet-${deps.name ?? 'mensajes'}:${owner}`, tell = () => listeners.forEach((f) => f());
  const put = (next: D[]) => { items = next; if (owner) store.set(key(), JSON.stringify(items)); tell(); };
  const read = (): D[] => { try { return JSON.parse(store.get(key()) ?? '[]') as D[]; } catch { return []; } };
  async function flush(): Promise<void> {
    if (busy || !owner) return;
    busy = true;
    const mine = owner;
    try {
      for (let d; owner === mine && (d = items.find((x) => !x.error)); ) {
        try {
          const sent = await deps.send(d);
          if (owner !== mine) return;
          put(items.filter((x) => x.id !== d!.id)); deps.onSent(sent);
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
    open(userId: string | null) { if (owner === userId) return; owner = userId; items = userId ? read() : []; tell(); void flush(); },
    /** Otra pestaña de la misma persona cambió la lista. */
    sync(changed: string | null) { if (owner && changed === key()) { items = read(); tell(); } },
    add(d: D) { put([...items, d]); void flush(); },
    retry(id: string) { put(items.map((x) => { if (x.id !== id) return x; const { error: _, ...d } = x; return d as unknown as D; })); void flush(); },
    drop(id: string) { put(items.filter((x) => x.id !== id)); },
  };
}
/** Manda lo pendiente cada tanto y al volver la conexión. Devuelve cómo parar. */
export function runOutbox(box: { open: (u: string | null) => void; flush: () => Promise<void>; sync: (k: string | null) => void }, userId: string): () => void {
  const go = () => { void box.flush(); }, other = (e: StorageEvent) => box.sync(e.key), t = setInterval(go, 5_000);
  box.open(userId); addEventListener('online', go); addEventListener('storage', other);
  return () => { clearInterval(t); removeEventListener('online', go); removeEventListener('storage', other); box.open(null); };
}
