import { simplify } from '@alas/core/gps';
import type { PointRow } from '../data/store.ts';

type Line = [lon: number, lat: number][];
/** Tramos con señal. Entre uno y otro no se dibuja nada: no se sabe por dónde fue. */
export function segments(points: PointRow[], gapMs: number, maxAccuracyM: number): Line[] {
  const out: PointRow[][] = [];
  let prev: PointRow | null = null;
  for (const p of points) {
    if (p.accuracy_m !== null && p.accuracy_m > maxAccuracyM) continue;
    if (!prev || p.t_ms - prev.t_ms > gapMs) out.push([]);
    out.at(-1)!.push(p); prev = p;
  }
  return out.filter((s) => s.length > 1).map((s) => simplify(s, 6).map((p) => [p.lon, p.lat]));
}

/** Lo dibujado de un viaje en curso. */
export interface Drawn { tripId: string; /** Hasta qué punto. */ seq: number; /** Último punto usado. */ tail: PointRow | null; /** Puntos sumados sin simplificar. */ raw: number; lines: Line[] }
/** Un punto más no vuelve a leer todo el viaje: en un día largo son miles. Cada tanto, o si algo no encaja, se rehace. */
export function grow(was: Drawn | null, tripId: string, last: PointRow | null, all: () => PointRow[], gapMs: number, maxAccuracyM: number): Drawn {
  const good = (p: PointRow) => p.accuracy_m === null || p.accuracy_m <= maxAccuracyM;
  if (was && last && was.tripId === tripId && last.seq === was.seq) return was;
  if (was?.tail && last && was.tripId === tripId && last.seq === was.seq + 1 && was.raw < 60 && was.lines.length) {
    if (!good(last)) return { ...was, seq: last.seq };
    if (last.t_ms - was.tail.t_ms <= gapMs) return { tripId, seq: last.seq, tail: last, raw: was.raw + 1, lines: [...was.lines.slice(0, -1), [...was.lines.at(-1)!, [last.lon, last.lat]]] };
  }
  const points = all(), lines = segments(points, gapMs, maxAccuracyM), tail = points.findLast(good) ?? null, end = lines.at(-1)?.at(-1);
  // Recién vuelta la señal hay un solo punto, sin línea: el siguiente no puede sumarse a la de antes del corte.
  return { tripId, seq: last?.seq ?? 0, tail: tail && end && end[0] === tail.lon && end[1] === tail.lat ? tail : null, raw: 0, lines };
}
