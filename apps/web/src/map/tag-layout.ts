import type { MapPadding } from './types.ts';

/** Medidas fijas (las mismas que map.css): así el reparto no necesita leer el DOM. */
export const TAG_SIZE = { normal: { width: 220, height: 128 }, compact: { width: 132, height: 44 } } as const;
export const STEM_PX = 24;
export const MAX_TAGS = 6;
/** Con más camiones en viaje a la vista que esto, solo quedan las fichas del elegido y del señalado. */
export const MAX_TRUCKS_WITH_TAGS = 12;
export const MIN_TAG_ZOOM = 5;
const GAP_PX = 8;
const DOT_PX = 9;
/** Con modelo 3D: alto del vástago y lugar que ocupa el camión alrededor de su posición. */
export const MODEL_STEM_PX = 58;
export const MODEL_DOT_PX = 24;

export interface TagCandidate {
  id: string; x: number; y: number;
  /** Elegido o señalado: va siempre. */
  must: boolean;
  /** Sin viaje: no lleva ficha por su cuenta, pero su punto tampoco se tapa. */
  idle?: boolean;
}
/** Ficha puesta: `dx` corre la tarjeta para que no se salga; el vástago y el punto quedan en la posición real. */
export interface TagPlacement { id: string; below: boolean; /** Centrada, o corrida a un lado para esquivar a otra. */ shift: -1 | 0 | 1; dx: number; }

const SPOTS = [false, true].flatMap((below) => ([0, 1, -1] as const).map((shift) => ({ below, shift })));
interface Rect { x0: number; y0: number; x1: number; y1: number; }

/**
 * Reparte las fichas en el área libre sin que se tapen. Primero las obligatorias, después las que ya estaban a la
 * vista (para que no parpadeen al mover el mapa) y al final el resto, en el orden recibido. Una ficha automática no
 * tapa el punto de otro camión: antes que esconderlo, no se muestra.
 */
export function layoutTags(
  candidates: readonly TagCandidate[],
  o: { width: number; height: number; padding: MapPadding; zoom: number; compact: boolean; shown: ReadonlyMap<string, TagPlacement>; stem?: number; dot?: number; /** Siempre arriba del camión; abajo solo si arriba no entra. */ up?: boolean },
): TagPlacement[] {
  const { stem = STEM_PX, dot: dotPx = DOT_PX } = o;
  const area: Rect = { x0: o.padding.left, y0: o.padding.top, x1: o.width - o.padding.right, y1: o.height - o.padding.bottom };
  const visible = candidates.filter((c) => c.x >= area.x0 && c.x <= area.x1 && c.y >= area.y0 && c.y <= area.y1);
  const automatic = o.zoom >= MIN_TAG_ZOOM && visible.filter((c) => !c.idle).length <= MAX_TRUCKS_WITH_TAGS;
  const rank = (c: TagCandidate) => (c.must ? 0 : o.shown.has(c.id) ? 1 : 2);
  const order = visible.filter((c) => c.must || (automatic && !c.idle)).sort((a, b) => rank(a) - rank(b));
  const size = o.compact ? TAG_SIZE.compact : TAG_SIZE.normal;
  const cardOf = (c: { x: number; y: number }, below: boolean, dx: number): Rect => {
    const x0 = c.x + dx - size.width / 2;
    const y0 = below ? c.y + stem : c.y - stem - size.height;
    return { x0, y0, x1: x0 + size.width, y1: y0 + size.height };
  };
  const current = visible.flatMap((c) => {
    const p = o.shown.get(c.id);
    return p ? [{ id: c.id, card: cardOf(c, p.below, p.dx) }] : [];
  });
  const taken: Rect[] = [];
  const out: TagPlacement[] = [];
  for (const c of order) {
    if (out.length >= MAX_TAGS) break;
    // El vástago tiene que caer dentro de la tarjeta, lejos de las esquinas redondeadas.
    const reach = size.width / 2 - 20;
    const min = area.x0 + GAP_PX + size.width / 2 - c.x;
    const max = area.x1 - GAP_PX - size.width / 2 - c.x;
    const dot = dotOf(c, dotPx);
    const before = o.shown.get(c.id);
    // Primero donde ya estaba, para no saltar de lado; una ficha nueva, donde desaloje a menos de las que se ven.
    const cost = (p: { below: boolean; shift: number; card: Rect }) => (before
      ? Number(p.below !== before.below || p.shift !== before.shift)
      : current.filter((k) => k.id !== c.id && overlaps(k.card, grow(p.card))).length);
    const fits = c.y - stem - size.height >= area.y0;
    const options = SPOTS.filter((s) => !o.up || s.below !== fits).map(({ below, shift }) => {
      const dx = clamp(Math.max(min, Math.min(max, shift * reach)), reach);
      return { below, shift, dx, card: cardOf(c, below, dx) };
    }).sort((a, b) => cost(a) - cost(b));
    const free = options.filter((p) => !taken.some((t) => overlaps(t, grow(p.card)) || overlaps(t, dot)));
    const clear = free.filter((p) => inside(p.card, area) && !visible.some((v) => v !== c && overlaps(p.card, dotOf(v, dotPx))));
    const pick = clear[0] ?? (c.must ? (free.find((p) => inside(p.card, area)) ?? free[0] ?? options[0]) : undefined);
    if (!pick) continue;
    taken.push(pick.card, dot);
    out.push({ id: c.id, below: pick.below, shift: pick.shift, dx: Math.round(pick.dx) });
  }
  return out;
}

/** Recorta el relleno para que siempre quede mapa: un panel más ancho que la pantalla no puede dejarlo sin lugar. */
export function fitPadding(p: MapPadding, width: number, height: number, minFree = 160): MapPadding {
  const kx = Math.min(1, Math.max(0, width - minFree) / Math.max(1, p.left + p.right));
  const ky = Math.min(1, Math.max(0, height - minFree) / Math.max(1, p.top + p.bottom));
  return { top: p.top * ky, bottom: p.bottom * ky, left: p.left * kx, right: p.right * kx };
}

const dotOf = (c: { x: number; y: number }, r: number): Rect => ({ x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r });
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
const grow = (r: Rect): Rect => ({ x0: r.x0 - GAP_PX, y0: r.y0 - GAP_PX, x1: r.x1 + GAP_PX, y1: r.y1 + GAP_PX });
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (r: Rect, area: Rect) => r.x0 >= area.x0 && r.y0 >= area.y0 && r.x1 <= area.x1 && r.y1 <= area.y1;
