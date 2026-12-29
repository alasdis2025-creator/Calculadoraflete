import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { isDown, step, until, WATCH, type Say, type ServerStatus, type Watch } from '../src/lib/server.ts';

const T = Date.parse('2026-06-10T12:00:00Z'), at = new Date(T + 300_000).toISOString();
const ok = (restartAt: string | null = null): ServerStatus => ({ now: '', startedAt: '', restartAt });
const run = (all: [ServerStatus | 'CAIDO', number][]) => { let w: Watch = WATCH; const out: (NonNullable<Say>['kind'] | null)[] = []; for (const [r, s] of all) { const [n, say] = step(w, r, T + s * 1000); w = n; out.push(say?.kind ?? null); } return out; };

it('avisa el reinicio una vez y de nuevo en el último minuto', () => { expect(run([[ok(), 0], [ok(at), 30], [ok(at), 60], [ok(at), 250], [ok(at), 280]])).toEqual([null, 'REINICIO', null, 'REINICIO', null]); });
it('avisa si se canceló, no si ya pasó la hora', () => { expect(run([[ok(at), 0], [ok(), 30]])).toEqual(['REINICIO', 'CANCELADO']); expect(run([[ok(at), 280], [ok(), 310]])).toEqual(['REINICIO', null]); });
it('una consulta fallida no es un corte; dos sí, y se avisa la vuelta', () => { expect(run([['CAIDO', 0], [ok(), 4], ['CAIDO', 8], ['CAIDO', 12], ['CAIDO', 16], [ok(), 20], [ok(), 50]])).toEqual([null, null, null, 'CAIDO', null, 'VOLVIO', null]); });
it('distingue el reinicio programado de un corte', () => {
  const down = (from: string | null, s: number) => { let w = step(WATCH, ok(from), T)[0]; w = step(w, 'CAIDO', T + s * 1000)[0]; return step(w, 'CAIDO', T + (s + 4) * 1000)[1]; };
  expect(down(at, 301)).toEqual({ kind: 'CAIDO', planned: true }); expect(down(null, 301)).toEqual({ kind: 'CAIDO', planned: false });
});
it('un error de permisos o de sesión no es un corte', () => { for (const s of [0, 502, 503, 504, 530]) expect(isDown(new ApiError(s, '', ''))).toBe(true); for (const s of [401, 403, 404, 500]) expect(isDown(new ApiError(s, '', ''))).toBe(false); expect(until(at, T)).toBe('en 5 min'); expect(until(at, T + 285_000)).toBe('en menos de 1 min'); expect(until(at, T - 10_000)).toBe('en 5 min'); });
