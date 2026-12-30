import { simplify } from '@alas/core';
import { loadSettings } from './context.ts';
import type { Ctx } from './context.ts';
import type { Fix, Pt, Step } from './roads.ts';
import { keepOnly } from './points.ts';
import { measureTrip } from './process.ts';
import type { Measured } from './process.ts';

export interface Trail { truckId: string; tripId: string; lines: [number, number][][] }
type Lines = Promise<Trail['lines']>;
/** Por base, la línea de cada viaje en curso y los parámetros con los que se midió. Se arma recién cuando alguien mira el mapa. */
const cache = new WeakMap<object, Map<string, { cfg: string; runs?: Fix[][]; lines?: Lines }>>();
const of = (ctx: Ctx) => { let m = cache.get(ctx.db); if (!m) cache.set(ctx.db, m = new Map()); return m; };

/** El recálculo ya midió el viaje: guarda su línea para que el mapa no lo mida otra vez. Sin medición, la olvida. */
export function rememberTrail(ctx: Ctx, tripId: string, m: Measured | null, tracking: unknown): void {
  if (!m) of(ctx).delete(tripId);
  else of(ctx).set(tripId, { cfg: JSON.stringify(tracking), runs: runsOf(m) });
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
    if (hit?.cfg !== cfg) { hit = { cfg, lines: measureTrip(ctx.db, ctx.db, t.id, s).then((m) => draw(ctx, runsOf(m))) }; seen.set(t.id, hit); hit.lines!.catch(() => seen.delete(t.id)); }
    hit.lines ??= draw(ctx, hit.runs!);
    out.push({ tripId: t.id, truckId: t.truck_id, lines: await hit.lines });
  }
  return out;
}
/** Los puntos válidos, cortados donde se perdió la señal. */
function runsOf(m: Measured | null): Fix[][] {
  if (!m) return [];
  const ok = new Set(m.result.verdicts.filter((v) => v.verdict === 'OK').map((v) => v.id)), cutAfter = new Set(m.result.gaps.map((g) => g.fromPointId));
  const parts: Fix[][] = [[]];
  for (const p of m.points) {
    if (!ok.has(p.id)) continue;
    parts.at(-1)!.push({ lat: p.lat, lon: p.lon, acc: p.accuracyM });
    if (cutAfter.has(p.id)) parts.push([]);
  }
  return parts.filter((x) => x.length > 1);
}
const thin = (l: Fix[], m: number): Pt[] => simplify(l, m).map((p) => [+p.lon.toFixed(5), +p.lat.toFixed(5)]);
/** Sobre las calles si se puede; si no, de punto a punto. */
async function draw(ctx: Ctx, runs: Fix[][]): Promise<Trail['lines']> {
  const steps = runs.length ? await ctx.streets?.(runs) : null;
  // Las curvas de una ruta larga traen miles de puntos: con 2 m no se nota y sigue dentro de la calzada.
  if (steps) return steps.map((r) => thin(lineOf(r).map(([lon, lat]) => ({ lon, lat })), 2)).filter((l) => l.length > 1);
  return runs.map((x) => thin(x, TOLERANCE_M));
}
const lineOf = (steps: Step[]): Pt[] => { const out: Pt[] = []; for (const [i, s] of steps.entries()) for (const p of i ? s.via : [s.at]) { const q = out.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p); } return out; };

/** Para el detalle de un viaje: la forma del camino desde el punto anterior, por punto dibujado. Sin red de calles, nada. */
export async function streetShape(ctx: Ctx, m: Measured, drawn: ReadonlySet<string>): Promise<Map<string, Pt[]>> {
  const ok = new Set(m.result.verdicts.filter((v) => v.verdict === 'OK').map((v) => v.id)), after = new Set(m.result.gaps.map((g) => g.toPointId)), cutAfter = new Set(m.result.gaps.map((g) => g.fromPointId));
  const runs: Measured['points'][] = [[]], out = new Map<string, Pt[]>();
  for (const p of m.points) if (ok.has(p.id)) { if (after.has(p.id) && runs.at(-1)!.length) runs.push([]); runs.at(-1)!.push(p); if (cutAfter.has(p.id)) runs.push([]); }
  const full = runs.filter((r) => r.length), steps = await ctx.streets?.(full.map((r) => r.map((p) => ({ lat: p.lat, lon: p.lon, acc: p.accuracyM }))));
  steps?.forEach((r, n) => { let via: Pt[] = []; r.forEach((s, i) => { via.push(...(i ? s.via : [s.at])); const id = full[n]![i]!.id; if (drawn.has(id)) { out.set(id, via.filter((p, k) => !k || p[0] !== via[k - 1]![0] || p[1] !== via[k - 1]![1])); via = []; } }); });
  return out;
}

const soon = async <T>(p: Promise<T | null>, ms: number): Promise<T | null> => { let timer!: NodeJS.Timeout; try { return await Promise.race([p, new Promise<null>((ok) => { timer = setTimeout(() => ok(null), ms); })]); } finally { clearTimeout(timer); } };
/** Cuántos puntos se miran para saber por qué calle viene un camión. */
const TAIL = 14;
const tails = new WeakMap<object, Map<string, { key: string; road: Pt[] | null }>>();
/** Por dónde viene cada camión en viaje, sobre la calle: el último punto es dónde dibujarlo. Lo que informó el GPS sigue en `lat` y `lon`. */
export async function liveRoads(ctx: Ctx, trucks: readonly { truckId: string; tripId: string | null; lat: number | null; lon: number | null; gpsTime: string | null }[]): Promise<Map<string, Pt[]>> {
  const out = new Map<string, Pt[]>(); let seen = tails.get(ctx.db); if (!seen) tails.set(ctx.db, seen = new Map());
  if (!ctx.streets) return out;
  const want: { truckId: string; tripId: string; key: string; at: Fix; ms: number }[] = [];
  for (const t of trucks) {
    if (!t.tripId || !t.gpsTime || t.lat === null || t.lon === null) { seen.delete(t.truckId); continue; }
    const key = `${t.tripId} ${t.gpsTime} ${t.lat} ${t.lon}`, hit = seen.get(t.truckId);
    if (hit?.key === key) { if (hit.road) out.set(t.truckId, hit.road); } else want.push({ truckId: t.truckId, tripId: t.tripId, key, at: { lat: t.lat, lon: t.lon }, ms: Date.parse(t.gpsTime) });
  }
  if (!want.length) return out;
  const { tracking } = await loadSettings(ctx.db);
  const rows = await ctx.db.query(`select x.trip_id, p.lat, p.lon, p.accuracy_m, p.device_time, p.source, p.phone from unnest($1::uuid[], $2::timestamptz[]) as x(trip_id, until)
    cross join lateral (select lat, lon, accuracy_m, device_time, source, phone from gps_points where trip_id = x.trip_id and device_time <= x.until and (verdict is null or verdict = 'OK') and (accuracy_m is null or accuracy_m <= $3) order by device_time desc, seq desc limit ${TAIL}) p`, [want.map((w) => w.tripId), want.map((w) => new Date(w.ms)), tracking.maxAccuracyM]);
  const runs = want.map((w) => {
    const mine = rows.filter((r) => r.trip_id === w.tripId).sort((a, b) => +b.device_time - +a.device_time), run: Fix[] = [];
    // Tiene que terminar donde está el camión; y con un hueco en el medio, por dónde fue antes no dice por dónde viene.
    let ms = w.ms; if (!mine.length || ms - +mine[0]!.device_time > 1_000) return [w.at];
    for (const p of mine) { if (ms - +p.device_time > tracking.gapS * 1000) break; if (p.source !== mine[0]!.source || p.phone !== mine[0]!.phone) continue; run.unshift({ lat: p.lat, lon: p.lon, acc: p.accuracy_m }); ms = +p.device_time; }
    return run;
  });
  // El mapa en vivo no espera a las calles: si tardan, esta vez va la posición sola.
  const steps = await soon(ctx.streets(runs), 1_500);
  want.forEach((w, i) => { const road = steps?.[i]?.length ? lineOf(steps[i]!) : null; if (steps) seen.set(w.truckId, { key: w.key, road }); if (road) out.set(w.truckId, road); });
  return out;
}
