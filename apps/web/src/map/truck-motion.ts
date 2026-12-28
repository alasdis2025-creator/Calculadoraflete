import { approxMeters, isValidPosition } from './geo.ts';
import type { LatLon } from './geo.ts';
import { bearing, metersBetween } from './truck-path.ts';
import type { Pt } from './truck-path.ts';
import type { LiveTruck } from './types.ts';

/** Más tiempo o distancia que esto entre dos posiciones: no se sabe por dónde fue, así que no se anima. */
export const MAX_ANIMATED_GAP_MS = 120_000;
export const MAX_ANIMATED_M = 3_000;
const MIN_DURATION_MS = 400;
/** Un GPS que informa cada 10 s se ve en movimiento continuo. Es también lo máximo que el dibujo va detrás del dato. */
const MAX_DURATION_MS = 12_000;
/** El próximo dato nunca llega exacto: con este margen el camión sigue andando hasta que llega, en vez de frenar y arrancar. */
const SLACK = 1.2;
/** Si ya informó que paró, llega rápido. */
const STOP_DURATION_MS = 2_500;
/** Con menos que esto, la dirección entre dos puntos es ruido del GPS. */
const MIN_COURSE_M = 15;

export interface TruckPosition { lat: number; lon: number; headingDeg: number | null; /** Hacia dónde apunta el modelo: rumbo informado o, si falta, el del último tramo. */ facing: number | null; }

interface Move {
  /** De lo dibujado al último dato, pasando por los puntos recibidos en el medio. */
  path: Pt[]; cum: number[];
  fromHeading: number | null; toHeading: number | null; fromFacing: number | null; toFacing: number | null;
  gpsMs: number; startMs: number; durationMs: number;
}

/** Interpola el giro por el lado corto (350° → 10° pasa por 0°). */
export function lerpHeading(a: number | null, b: number | null, k: number): number | null {
  if (a === null || b === null) return b;
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + d * k) % 360) + 360) % 360;
}

export interface ReceiveOptions {
  /** ¿Vale la pena mostrar ese movimiento? No con la pestaña oculta, ni con movimiento reducido, ni si no se ve. */
  animate: (from: LatLon, to: LatLon) => boolean;
  /** Posición nueva. `known`: se sabe que no hubo un hueco desde la anterior. */
  onPosition?: (id: string, to: Pt, known: boolean) => void;
}

/**
 * Suaviza el paso entre la posición dibujada y la última recibida. Termina exactamente en la recibida y se queda
 * ahí: nunca adelanta al camión más allá de lo que informó.
 */
export class TruckMotion {
  #moves = new Map<string, Move>();

  receive(trucks: readonly LiveTruck[], nowMs: number, opts: ReceiveOptions): void {
    const next = new Map<string, Move>();
    for (const t of trucks) {
      if (!isValidPosition(t.lat, t.lon)) continue;
      const to: Pt = [t.lon!, t.lat!];
      const gpsMs = t.gpsTime ? Date.parse(t.gpsTime) : NaN;
      const prev = this.#moves.get(t.truckId);
      const end = prev?.path.at(-1);
      if (prev && end![0] === to[0] && end![1] === to[1]) {
        // Misma posición: si hay un movimiento en curso, sigue hasta terminar.
        next.set(t.truckId, { ...prev, gpsMs, toHeading: t.headingDeg, toFacing: t.stopped ? prev.toFacing ?? t.headingDeg : t.headingDeg ?? prev.toFacing });
        continue;
      }
      const from = prev ? at(prev, nowMs) : null;
      const elapsed = prev ? gpsMs - prev.gpsMs : NaN;
      const known = elapsed > 0 && elapsed <= MAX_ANIMATED_GAP_MS && approxMeters(from!, { lon: to[0], lat: to[1] }) <= MAX_ANIMATED_M;
      opts.onPosition?.(t.truckId, to, known);
      const durationMs = known && opts.animate(from!, { lon: to[0], lat: to[1] }) ? Math.min(t.stopped ? STOP_DURATION_MS : MAX_DURATION_MS, Math.max(MIN_DURATION_MS, elapsed * SLACK)) : 0;
      const course = known && metersBetween(end!, to) > MIN_COURSE_M ? bearing(end!, to) : null;
      // Quieto, el rumbo del GPS gira solo: vale el que traía.
      const toFacing = (t.stopped ? from?.facing : null) ?? t.headingDeg ?? course ?? from?.facing ?? null;
      const path = durationMs > 0 ? [[from!.lon, from!.lat] as Pt, ...remaining(prev!, nowMs), to] : [to];
      next.set(t.truckId, {
        path, cum: lengths(path), gpsMs, startMs: nowMs, durationMs,
        fromHeading: from?.headingDeg ?? null, toHeading: t.headingDeg, fromFacing: from?.facing ?? null, toFacing,
      });
    }
    this.#moves = next;
  }

  /** Posición a dibujar, o null si nunca informó una válida. */
  position(truckId: string, nowMs: number): TruckPosition | null {
    const m = this.#moves.get(truckId);
    return m ? at(m, nowMs) : null;
  }

  /** Última posición recibida, aunque el dibujo todavía no haya llegado. */
  target(truckId: string): LatLon | null {
    const p = this.#moves.get(truckId)?.path.at(-1);
    return p ? { lon: p[0], lat: p[1] } : null;
  }

  isMoving(nowMs: number): boolean {
    for (const m of this.#moves.values()) if (nowMs < m.startMs + m.durationMs) return true;
    return false;
  }

  /** Llegó el recorrido con más detalle: lo que falta se hace por ahí. El destino y la hora de llegada no cambian. */
  reroute(truckId: string, ahead: readonly Pt[], nowMs: number): void {
    const m = this.#moves.get(truckId);
    const left = m ? m.startMs + m.durationMs - nowMs : 0;
    if (!m || left <= 0 || ahead.length < 2) return;
    const to = m.path.at(-1)!;
    if (metersBetween(ahead.at(-1)!, to) > MIN_COURSE_M) return;
    const p = at(m, nowMs);
    const path: Pt[] = [[p.lon, p.lat], ...ahead.slice(0, -1), to];
    this.#moves.set(truckId, { ...m, path, cum: lengths(path), startMs: nowMs, durationMs: left, fromHeading: p.headingDeg, fromFacing: p.facing });
  }

  /** Dirección del recorrido, para el que no informó rumbo ni se movió todavía. */
  orient(truckId: string, deg: number | null): void {
    const m = this.#moves.get(truckId);
    if (m && m.toFacing === null) m.toFacing = m.fromFacing = deg;
  }

  /** Lleva todo a la última posición recibida. */
  settle(): void {
    for (const m of this.#moves.values()) m.durationMs = 0;
  }
}

function lengths(path: readonly Pt[]): number[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + metersBetween(path[i - 1]!, path[i]!));
  return cum;
}

/** Punto a `d` metros del comienzo. */
function along(m: Move, d: number): Pt {
  const goal = Math.min(m.cum.at(-1)!, Math.max(0, d));
  let i = 1;
  while (i < m.cum.length - 1 && m.cum[i]! < goal) i++;
  const [a, b, len] = [m.path[i - 1]!, m.path[i]!, m.cum[i]! - m.cum[i - 1]!];
  const f = len > 0 ? (goal - m.cum[i - 1]!) / len : 1;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
/** En marcha apunta hacia donde va la calle, y entra y sale de ese rumbo de a poco: dobla en la curva y no de costado. */
function facingAt(m: Move, k: number): number | null {
  const total = m.cum.at(-1)!, d = k * total;
  if (total < 2 * MIN_COURSE_M) return lerpHeading(m.fromFacing, m.toFacing, k);
  const course = bearing(along(m, d - MIN_COURSE_M), along(m, d + MIN_COURSE_M));
  const entering = lerpHeading(m.fromFacing, course, Math.min(1, k * 5));
  return k > 0.85 ? lerpHeading(entering, m.toFacing ?? entering, (k - 0.85) / 0.15) : entering;
}

const progress = (m: Move, nowMs: number) => (m.durationMs > 0 ? Math.min(1, Math.max(0, (nowMs - m.startMs) / m.durationMs)) : 1);
/** Tramo en el que está: índice de su punta. */
function segment(m: Move, k: number): number {
  const d = k * m.cum.at(-1)!;
  let i = 1;
  while (i < m.cum.length - 1 && m.cum[i]! < d) i++;
  return i;
}

function remaining(m: Move, nowMs: number): Pt[] {
  const k = progress(m, nowMs);
  return k >= 1 ? [] : m.path.slice(segment(m, k));
}

function at(m: Move, nowMs: number): TruckPosition {
  const k = progress(m, nowMs);
  if (k >= 1) { const p = m.path.at(-1)!; return { lon: p[0], lat: p[1], headingDeg: m.toHeading, facing: m.toFacing }; }
  const i = segment(m, k);
  const a = m.path[i - 1]!;
  const b = m.path[i]!;
  const len = m.cum[i]! - m.cum[i - 1]!;
  const f = len > 0 ? Math.min(1, Math.max(0, (k * m.cum.at(-1)! - m.cum[i - 1]!) / len)) : 1;
  return {
    lat: a[1] + (b[1] - a[1]) * f, lon: a[0] + (b[0] - a[0]) * f,
    headingDeg: lerpHeading(m.fromHeading, m.toHeading, k), facing: facingAt(m, k),
  };
}
