// Cambios de la oficina hechos sin conexión. Solo datos que se pueden aplicar más tarde: ni plata, ni claves, ni borrados.
import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '../ui/toast.tsx';
import { ApiError, noAnswer } from './api.ts';
import { createOutbox, runOutbox } from './outbox.ts';
import { previewing } from './preview.ts';
import { refresh } from './queries.ts';
import { api, useMe } from './session.tsx';

export interface Change {
  method: 'post' | 'patch'; path: string; body: Record<string, unknown>; /** Qué es, para quien lo hizo: "Camión ABC123". */ label: string;
  /** Lo que había al editar: si mientras tanto otra persona lo cambió, no se pisa. */ was?: { list: string; id: string; values: Record<string, unknown> };
}
export interface Pending extends Change { id: string; at: string; error?: string }

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || String(a ?? '') === String(b ?? '');
/** ¿Alguien cambió estos mismos datos a otra cosa? Si ya están como se pidió, no hay conflicto. */
export const clashes = (c: Change, now: Record<string, unknown> | undefined): boolean => !!c.was && !!now && Object.entries(c.was.values).some(([k, before]) => !same(now[k], before) && !same(now[k], c.body[k]));

/** Lo que va a haber cuando salga: lo de ahora con lo que este equipo ya tiene en espera. Si no, editar dos veces lo mismo sin conexión choca consigo mismo. */
function after(c: Change): Change {
  if (!c.was) return c;
  const { list, id } = c.was, values = { ...c.was.values };
  for (const p of pending.items()) if (!p.error && p.was?.list === list && p.was.id === id) for (const k of Object.keys(values)) if (k in p.body) values[k] = p.body[k];
  return { ...c, was: { list, id, values } };
}

const send = (c: Change, id: string) => api[c.method](c.path, c.body, { key: id, timeoutMs: 15_000 });
let drained: (() => void) | null = null;
export const pending = createOutbox<Pending, unknown>({
  name: 'cambios',
  send: async (p) => {
    if (p.was) { const now = (await api.all<{ id: string }>(p.was.list)).find((r) => r.id === p.was!.id); if (clashes(p, now as Record<string, unknown> | undefined)) throw new ApiError(409, 'CAMBIO', 'Otra persona cambió estos datos.'); }
    return send(p, p.id);
  },
  onSent: () => { if (!pending.items().some((p) => !p.error)) drained?.(); },
});
export const usePending = () => useSyncExternalStore(pending.subscribe, pending.items);
/** Mandarlo igual: gana este cambio. */
export function retryPending(p: Pending) { const { error: _, was: __, ...rest } = p; pending.drop(p.id); pending.add(rest); }

/** Guarda en el servidor o, sin conexión, en este equipo. El identificador va desde el primer intento: si se cortó antes de la respuesta, repetir no duplica. */
export async function keep(c: Change): Promise<'ENVIADO' | 'EN_ESPERA'> {
  const p: Pending = { ...after(c), id: crypto.randomUUID(), at: new Date().toISOString() };
  // Respeta el orden: lo de antes sale antes.
  if (pending.items().some((x) => !x.error)) { pending.add(p); return 'EN_ESPERA'; }
  try { await send(p, p.id); return 'ENVIADO'; } catch (e) { if (previewing || !noAnswer(e)) throw e; pending.add(p); return 'EN_ESPERA'; }
}
export const KEPT = 'Guardado en este equipo. Sale al reconectar';
/** Guardar desde un formulario: avisa qué pasó y actualiza lo que se ve. */
export function useKeep() {
  const qc = useQueryClient();
  return async (c: Change, done: string, ...keys: string[]) => {
    if ((await keep(c)) === 'EN_ESPERA') { toast(KEPT); return; }
    await refresh(qc, ...keys); toast(done);
  };
}
export function usePendingRunner() {
  const me = useMe(), qc = useQueryClient();
  useEffect(() => {
    if (previewing) return;
    drained = () => { toast('Cambios enviados'); void qc.invalidateQueries(); };
    return runOutbox(pending, me.id);
  }, [me.id, qc]);
}
