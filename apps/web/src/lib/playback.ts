import type { TrackPoint } from './types.ts';

export interface Timeline { /** Índices de `points` que se dibujan. */ idx: number[]; /** Segundos de reproducción acumulados de cada uno. */ at: number[]; total: number }
/** Una espera sin puntos (hueco de señal) dura como mucho esto en la reproducción. */
export const MAX_STEP_S = 120;

/** Línea de tiempo con los puntos válidos. Los huecos largos se acortan para no mirar un camión quieto. */
export function buildTimeline(points: TrackPoint[], maxStepS = MAX_STEP_S): Timeline {
  const idx: number[] = [], at: number[] = [];
  let t = 0, prev: number | null = null;
  points.forEach((p, i) => {
    if (p.verdict !== 'OK') return;
    const now = Date.parse(p.t);
    if (prev !== null) t += Math.min(maxStepS, Math.max(0, (now - prev) / 1000));
    prev = now;
    idx.push(i); at.push(t);
  });
  return { idx, at, total: t };
}
/** Posición (dentro de `idx`) que corresponde a un instante de la reproducción. */
export function positionAt(tl: Timeline, t: number): number {
  let lo = 0, hi = tl.at.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((tl.at[mid] ?? 0) <= t) lo = mid; else hi = mid - 1; }
  return Math.max(0, lo);
}
/** Instante de la reproducción más cercano a una hora real, para saltar a una parada. */
export function timeAt(tl: Timeline, points: TrackPoint[], iso: string): number {
  const target = Date.parse(iso);
  for (let k = 0; k < tl.idx.length; k++) if (Date.parse(points[tl.idx[k]!]!.t) >= target) return tl.at[k] ?? 0;
  return tl.total;
}
