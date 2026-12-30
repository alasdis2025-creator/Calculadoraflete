import { approxMeters } from './geo.ts';
import type { LatLon } from './geo.ts';
import type { Trail } from './types.ts';

export type Pt = [lon: number, lat: number];
const RAD = Math.PI / 180;
/** El servidor simplifica el recorrido con 6 m de tolerancia; con el error del GPS, hasta acá es el mismo camino. */
const NEAR_M = 60;
/** El recorrido viene redondeado a 5 decimales, alrededor de un metro. */
const SAME_M = 3;
const MAX_SEEN = 1_200;
/** Con un punto más, la calle elegida puede corregirse: hasta acá sigue siendo el mismo lugar. */
const ROAD_M = 30;

const ll = (p: Pt): LatLon => ({ lon: p[0], lat: p[1] });
export const metersBetween = (a: Pt, b: Pt) => approxMeters(ll(a), ll(b));

/** Rumbo de a hacia b en grados, 0 = norte, horario. */
export function bearing(a: Pt, b: Pt): number {
  return (Math.atan2((b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), b[1] - a[1]) / RAD + 360) % 360;
}

/** Punto de la línea más cercano a `p`. Ante empate, el más nuevo: un camión que vuelve pasa dos veces por el mismo lugar. */
export function nearest(line: readonly Pt[], p: Pt): { index: number; at: Pt; meters: number } | null {
  const k = Math.cos(p[1] * RAD);
  let best: { index: number; at: Pt; meters: number } | null = null;
  for (let i = line.length - 2; i >= 0; i--) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dx = (b[0] - a[0]) * k;
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 1 : Math.max(0, Math.min(1, (((p[0] - a[0]) * k) * dx + (p[1] - a[1]) * dy) / len));
    const at: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const meters = metersBetween(at, p);
    if (!best || meters < best.meters - 0.5) best = { index: i, at, meters };
  }
  return best;
}

/** Separa la línea donde está `p`: lo ya recorrido y lo que falta. null si `p` no está sobre ella. */
export function splitLine(line: readonly Pt[], p: Pt): { done: Pt[]; rest: Pt[] } | null {
  const n = nearest(line, p);
  if (!n || n.meters > NEAR_M) return null;
  return { done: [...line.slice(0, n.index + 1), n.at], rest: [n.at, ...line.slice(n.index + 1)] };
}

/** Los últimos `meters` de una línea. Con `step` saltea los puntos que están más cerca que eso del anterior; las puntas quedan. */
export function lastMeters(line: readonly Pt[], meters: number, step = 0): Pt[] {
  if (line.length < 2) return [...line];
  const out: Pt[] = [line.at(-1)!];
  let left = meters, skipped = 0;
  for (let i = line.length - 1; i > 0; i--) {
    const [b, a] = [line[i]!, line[i - 1]!], m = metersBetween(a, b);
    if (m >= left) { const t = m ? left / m : 0; if (t > 0) out.push([b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t]); break; }
    left -= m;
    skipped += m;
    if (skipped >= step || i === 1) { out.push(a); skipped = 0; }
  }
  return out.reverse();
}

const closest = (seen: readonly Pt[], to: Pt): number => seen.reduce((b, p, i) => { const m = metersBetween(p, to); return m <= b.m ? { i, m } : b; }, { i: -1, m: ROAD_M }).i;
/** Lo que sigue en la calle después de `p`, sin la punta. Vacío si `p` no está sobre ella. */
export function roadFrom(road: readonly Pt[], p: Pt): Pt[] {
  const n = nearest(road, p);
  return n && n.meters <= ROAD_M ? road.slice(n.index + 1, -1) : [];
}

interface State {
  older: Pt[][];
  /** Tramo actual, ya recorrido: cambia solo cuando llega un recorrido nuevo. */
  fixed: Pt[];
  /** Desde el final de `fixed` hasta el último punto conocido. El camión está en algún lugar de acá. */
  tip: Pt[];
  joined: boolean;
}

/**
 * Lo que cada camión lleva dibujado detrás. Une el recorrido del servidor con las posiciones en vivo solo cuando
 * consta que son consecutivas: si hubo un hueco, la línea queda cortada donde se cortó.
 */
export class TrailBook {
  #states = new Map<string, State>();
  /** Posiciones recibidas sin interrupción, por camión. */
  #seen = new Map<string, Pt[]>();

  /** `known`: se sabe que entre la posición anterior y esta no hubo un hueco. */
  received(id: string, path: readonly Pt[], known: boolean): void {
    const seen = this.#seen.get(id);
    if (known && seen) {
      seen.push(...path);
      if (seen.length > MAX_SEEN) seen.splice(0, seen.length - MAX_SEEN);
      const s = this.#states.get(id);
      if (s?.joined) s.tip.push(...path);
      return;
    }
    this.#seen.set(id, [path.at(-1)!]);
    const s = this.#states.get(id);
    if (s?.joined) Object.assign(s, { fixed: [...s.fixed, ...s.tip.slice(1)], tip: [], joined: false });
  }

  keep(ids: ReadonlySet<string>): void {
    for (const id of this.#seen.keys()) if (!ids.has(id)) this.#seen.delete(id);
  }

  setTrails(trails: readonly Trail[], drawnAt: (id: string) => Pt | null): void {
    this.#states = new Map(trails.flatMap(({ truckId, lines }): [string, State][] => {
      const valid = lines.filter((l) => l.length > 1);
      const last = valid.at(-1);
      if (!last) return [];
      const older = valid.slice(0, -1);
      const seen = this.#seen.get(truckId) ?? [];
      const same = seen.findLastIndex((p) => metersBetween(p, last.at(-1)!) <= SAME_M), end = same < 0 ? closest(seen, last.at(-1)!) : same;
      const full = end < 0 ? last : [...last, ...seen.slice(end + 1)];
      const p = drawnAt(truckId);
      const split = p && splitLine(full, p);
      return [[truckId, split ? { older, fixed: split.done, tip: split.rest, joined: true } : { older, fixed: last, tip: [], joined: false }]];
    }));
  }

  /** Líneas ya recorridas, para la fuente del mapa. */
  lines(): { id: string; older: Pt[][]; fixed: Pt[] }[] {
    return [...this.#states].map(([id, { older, fixed }]) => ({ id, older, fixed }));
  }

  /** Del final de lo ya dibujado hasta el camión. Vacío si no consta que esté unido. */
  tail(id: string, at: Pt): Pt[] {
    const s = this.#states.get(id);
    if (!s?.joined || s.tip.length === 0) return [];
    const n = nearest(s.tip, at);
    return n ? [...s.tip.slice(0, n.index + 1), at] : [s.tip[0]!, at];
  }

  /** Lo que falta recorrer hasta el último punto conocido. */
  ahead(id: string, at: Pt): Pt[] {
    const s = this.#states.get(id);
    const split = s?.joined ? splitLine(s.tip, at) : null;
    return split ? split.rest.slice(1) : [];
  }

  /** Dirección del último tramo recorrido. */
  course(id: string): number | null {
    const s = this.#states.get(id);
    const line = s && [...s.fixed, ...s.tip.slice(1)];
    if (!line) return null;
    const end = line.at(-1)!;
    const from = line.findLast((p) => metersBetween(p, end) > 15);
    return from ? bearing(from, end) : null;
  }
}
