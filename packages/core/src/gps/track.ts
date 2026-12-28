import type { GpsPoint, PointVerdict, TrackGap, TrackResult, TrackingConfig } from '../types.ts';
import { Engine, newState } from './engine.ts';
import type { EngineState } from './engine.ts';
import { groundM } from './geo.ts';

export const isValidVerdict = (v: PointVerdict | undefined): boolean => v === 'OK' || v === 'RUIDO_DETENIDO';

const FIELDS = ['lat', 'lon', 'accuracyM', 'speedMps', 'mocked', 'tripId', 'truckId', 'source'] as const;
const compare = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Un punto por id, por hora del dispositivo y seq. El orden es total: no depende de cómo llegaron. */
export function canonicalOrder(points: GpsPoint[]): GpsPoint[] {
  const keyed = points.map((p) => ({ p, t: Date.parse(p.deviceTime) }));
  keyed.sort((a, b) => compare(Number.isNaN(a.t) ? -Infinity : a.t, Number.isNaN(b.t) ? -Infinity : b.t)
    || a.p.seq - b.p.seq || compare(a.p.id, b.p.id)
    || FIELDS.reduce((r, f) => r || compare(String(a.p[f]), String(b.p[f])), 0));
  const seen = new Set<string>();
  return keyed.filter(({ p }) => !seen.has(p.id) && seen.add(p.id)).map(({ p }) => p);
}

/**
 * Mide un viaje completo. Un reenvío (mismo id) no genera un segundo veredicto: el resultado es idéntico
 * con o sin él. RUIDO_DETENIDO es un punto válido que no suma distancia. Si la posición cambia de golpe y
 * se sostiene, el salto figura en `gaps` aunque dure menos que `gapS`: son metros que no se midieron.
 */
export function processTrack(points: GpsPoint[], cfg: TrackingConfig): TrackResult {
  const sorted = canonicalOrder(points);
  const verdictOf = new Map<string, PointVerdict>();
  const metersAt = new Map<string, number>();
  const gaps: TrackGap[] = [];
  const iso = new Map(sorted.map((p) => [p.id, p.deviceTime]));
  const engine = new Engine(cfg, newState(), {
    verdict: (id, v) => verdictOf.set(id, v),
    measured: (p, m) => metersAt.set(p.id, m),
    gap: (a, b) => gaps.push({
      fromPointId: a.id, toPointId: b.id, startedAt: iso.get(a.id)!, endedAt: iso.get(b.id)!, durationS: b.t - a.t, straightM: groundM(a, b),
    }),
    undoGap: () => gaps.pop(),
  });
  for (const p of sorted) engine.push(p);
  engine.finish();

  const verdicts = sorted.map((p) => ({ id: p.id, verdict: verdictOf.get(p.id)! }));
  const cumulative = verdicts.filter((v) => isValidVerdict(v.verdict)).map(({ id }) => ({ id, distanceM: metersAt.get(id)! }));
  // El tramo en curso puede achicarse al confirmarse; el acumulado publicado nunca retrocede.
  for (let i = cumulative.length - 2; i >= 0; i--) cumulative[i]!.distanceM = Math.min(cumulative[i]!.distanceM, cumulative[i + 1]!.distanceM);

  return {
    verdicts, gaps, cumulative,
    distanceM: cumulative.at(-1)?.distanceM ?? 0,
    coverage: coverageOf(sorted, verdicts, gaps, cfg),
    validPoints: cumulative.length,
    rejectedPoints: verdicts.length - cumulative.length,
  };
}

/** Sobre todo lo recibido, no solo entre puntos válidos: arrancar o terminar sin señal útil también resta. */
function coverageOf(sorted: GpsPoint[], verdicts: TrackResult['verdicts'], gaps: TrackGap[], cfg: TrackingConfig): number {
  const first = verdicts.findIndex((v) => isValidVerdict(v.verdict));
  const last = verdicts.findLastIndex((v) => isValidVerdict(v.verdict));
  if (first === last) return 0;
  const t = sorted.map((p) => Date.parse(p.deviceTime) / 1000);
  const DAY = 86400;
  let from = first;
  while (from > 0 && t[from]! - t[from - 1]! <= DAY && verdicts[from - 1]!.verdict !== 'FUERA_DE_ORDEN') from--;
  let to = last;
  while (to < t.length - 1 && t[to + 1]! - t[to]! <= DAY && verdicts[to + 1]!.verdict !== 'FUERA_DE_ORDEN') to++;
  const total = t[to]! - t[from]!;
  if (!(total > 0)) return 0;
  const edge = (s: number): number => (s > cfg.gapS ? s : 0);
  const lost = gaps.reduce((s, g) => s + g.durationS, 0) + edge(t[first]! - t[from]!) + edge(t[to]! - t[last]!);
  return Math.max(0, Math.min(1, 1 - lost / total));
}

/**
 * Odómetro en vivo del teléfono, O(1) por punto. Con los puntos en orden, `distanceM` es igual al de
 * `processTrack` sobre los mismos puntos. `push` responde con lo que se sabe en ese momento: un veredicto
 * puede corregirse después (un pico se confirma con el punto siguiente), y `distanceM` puede bajar un poco.
 */
export class TrackAccumulator {
  private readonly engine: Engine;

  /** `restored`: lo que devolvió `snapshot()`, tal cual o pasado por JSON. Si no es válido, falla: hay que reconstruir desde los puntos guardados. */
  constructor(cfg: TrackingConfig, restored?: unknown) {
    this.engine = new Engine(cfg, restored == null ? newState() : checkedState(restored));
  }

  push(p: GpsPoint): PointVerdict { return this.engine.push(p); }
  get distanceM(): number { return this.engine.distanceM(); }
  snapshot(): unknown { return JSON.parse(JSON.stringify(this.engine.s)); }
}

function checkedState(raw: unknown): EngineState {
  const s = raw as Partial<EngineState> | null;
  if (typeof s !== 'object' || s === null || s.version !== 1 || typeof s.meter?.sum !== 'number'
    || !Array.isArray(s.meter.held) || !Array.isArray(s.rivals) || !Array.isArray(s.young) || !Array.isArray(s.recentIds) || !s.sameTime) {
    throw new Error('Snapshot de recorrido inválido: reconstruí el acumulador desde los puntos guardados.');
  }
  return JSON.parse(JSON.stringify(s)) as EngineState;
}
