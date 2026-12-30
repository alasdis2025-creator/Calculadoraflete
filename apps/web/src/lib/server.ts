// El estado del servidor: si contesta, si va a reiniciarse y cómo está.
import { ApiError } from './api.ts';

export interface ServerStatus { now: string; startedAt: string; restartAt: string | null; canRestart?: boolean; downFrom?: string | null; windowsRestart?: boolean }
export type Level = 'OK' | 'AVISO' | 'FALLA';
export interface ServerHealth { available: boolean; level?: Level; summary?: string; checkedAt?: string | null; checks?: { id: 'base' | 'internet' | 'km' | 'espacio' | 'copias' | 'disco' | 'memoria'; label: string; level: Level; value: string }[]; entries?: { at: string; level: Level; text: string; did?: string }[] }

export const LOOK_MS = 30_000, LOST_MS = 4_000;
/** No llegó al servidor, o contestó por él lo que está adelante (túnel o proxy). */
export const isDown = (e: unknown) => e instanceof ApiError && (e.status === 0 || (e.status >= 502 && e.status <= 504) || e.status === 530);
/** "en 5 min", "en menos de 1 min". */
export function until(at: string, now: number): string { const m = Math.round((Date.parse(at) - now) / 60_000); return m < 1 ? 'en menos de 1 min' : `en ${m} min`; }

export interface Watch { misses: number; down: boolean; /** El último reinicio programado que se vio. */ restartAt: string | null; /** Qué avisos ya se mostraron. */ told: string | null }
export const WATCH: Watch = { misses: 0, down: false, restartAt: null, told: null };
export type Say = { kind: 'REINICIO'; at: string; last: boolean } | { kind: 'CANCELADO' } | { kind: 'CAIDO'; planned: boolean } | { kind: 'VOLVIO' } | null;
/** Qué contar después de cada consulta. Cada cosa se dice una vez; el reinicio, además, un minuto antes. */
export function step(w: Watch, r: ServerStatus | 'CAIDO', now: number): [Watch, Say] {
  if (r === 'CAIDO') {
    const misses = w.misses + 1;
    if (w.down || misses < 2) return [{ ...w, misses }, null];
    return [{ ...w, misses, down: true }, { kind: 'CAIDO', planned: !!w.restartAt && Math.abs(now - Date.parse(w.restartAt)) < 120_000 }];
  }
  if (w.down) return [{ ...WATCH, restartAt: r.restartAt }, { kind: 'VOLVIO' }];
  const next = { ...w, misses: 0, restartAt: r.restartAt };
  if (!r.restartAt) return w.restartAt && Date.parse(w.restartAt) > now ? [{ ...next, told: null }, { kind: 'CANCELADO' }] : [{ ...next, told: null }, null];
  const last = Date.parse(r.restartAt) - now <= 60_000, key = `${r.restartAt}${last ? '!' : ''}`;
  return w.told === key ? [next, null] : [{ ...next, told: key }, { kind: 'REINICIO', at: r.restartAt, last }];
}
