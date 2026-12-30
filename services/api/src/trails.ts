import { simplify } from '@alas/core';
import { loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import { keepOnly } from './points.ts';
import { measureTrip } from './process.ts';
import type { Measured } from './process.ts';

export interface Trail { truckId: string; tripId: string; lines: [number, number][][] }
type Lines = Promise<Trail['lines']>;
/** Por base, la línea de cada viaje en curso y los parámetros con los que se midió. */
const cache = new WeakMap<object, Map<string, { cfg: string; lines: Lines }>>();
const of = (ctx: Ctx) => { let m = cache.get(ctx.db); if (!m) cache.set(ctx.db, m = new Map()); return m; };

/** El recálculo ya midió el viaje: guarda su línea para que el mapa no lo mida otra vez. Sin medición, la olvida. */
export function rememberTrail(ctx: Ctx, tripId: string, m: Measured | null, tracking: unknown): void {
  if (!m) of(ctx).delete(tripId);
  else of(ctx).set(tripId, { cfg: JSON.stringify(tracking), lines: Promise.resolve(linesOf(m)) });
}
/** Cerca del error del GPS: de cerca la línea sigue la calle y no corta las curvas. */
const TOLERANCE_M = 6;
/** Recorrido de cada viaje en curso, para dibujar. Solo puntos válidos; en un hueco sin señal la línea se corta. */
export async function liveTrails(ctx: Ctx, providerId?: string): Promise<Trail[]> {
  const trips = await ctx.db.query(`select id, truck_id, provider_id, demo from trips where status = 'EN_CURSO' order by id`), s = await loadSettings(ctx.db), cfg = JSON.stringify(s.tracking), seen = of(ctx);
  const live = new Set(trips.map((t) => t.id));
  keepOnly(ctx.db, live);
  for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);
  const out: Trail[] = [];
  for (const t of trips) {
    if (providerId && (t.demo || t.provider_id !== providerId)) continue;
    let hit = seen.get(t.id);
    // La promesa queda guardada: dos paneles a la vez esperan la misma medición.
    if (hit?.cfg !== cfg) { hit = { cfg, lines: measureTrip(ctx.db, ctx.db, t.id, s).then(linesOf) }; seen.set(t.id, hit); hit.lines.catch(() => seen.delete(t.id)); }
    out.push({ tripId: t.id, truckId: t.truck_id, lines: await hit.lines });
  }
  return out;
}
function linesOf(m: Measured | null): Trail['lines'] {
  if (!m) return [];
  const ok = new Set(m.result.verdicts.filter((v) => v.verdict === 'OK').map((v) => v.id)), cutAfter = new Set(m.result.gaps.map((g) => g.fromPointId));
  const parts: { lat: number; lon: number }[][] = [[]];
  for (const p of m.points) {
    if (!ok.has(p.id)) continue;
    parts.at(-1)!.push({ lat: p.lat, lon: p.lon });
    if (cutAfter.has(p.id)) parts.push([]);
  }
  return parts.filter((x) => x.length > 1).map((x) => simplify(x, TOLERANCE_M).map((p) => [+p.lon.toFixed(5), +p.lat.toFixed(5)] as [number, number]));
}
