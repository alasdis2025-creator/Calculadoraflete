import { approxMeters, isValidPosition } from './geo.ts';
import type { LatLon } from './geo.ts';
import { bearing, metersBetween, roadFrom } from './truck-path.ts';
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
/** Si ya informó que paró, llega rápido: frena desde la velocidad que traía. */
const STOP_MIN_MS = 1_800, STOP_MAX_MS = 5_000;
/** Parte del movimiento en que pasa de la velocidad que traía a la nueva. */
const RAMP = 0.3, STOP_RAMP = 0.2;
/** Parte final en que frena. Sin frenada anunciada, es el margen: si el próximo dato llega a tiempo, no se nota. */
const BRAKE = 1 - 1 / SLACK, STOP_BRAKE = 0.75;
/** En un quiebre del recorrido dobla redondeando esto, menos que el error del GPS. */
const ROUND_M = 9;
/** Cuánta calle mira para apuntar, adelante y atrás. */
const LOOK_M = 24;
/** Lo que tarda en pasar del rumbo que traía al de la calle. */
const ENTER_MS = 1_200;
/** Con menos que esto, la dirección entre dos puntos es ruido del GPS. */
const MIN_COURSE_M = 15;

export interface TruckPosition { lat: number; lon: number; headingDeg: number | null; /** Hacia dónde apunta el modelo: rumbo informado o, si falta, el del último tramo. */ facing: number | null; }

interface Move {
  /** De lo dibujado al último dato, pasando por los puntos recibidos en el medio. */
  path: Pt[]; cum: number[];
  fromHeading: number | null; toHeading: number | null; fromFacing: number | null; toFacing: number | null;
  gpsMs: number; startMs: number; durationMs: number;
  /** Velocidad al empezar y de crucero, en metros por milisegundo, y cuánto dura cada cambio. */
  v0: number; cruise: number; rampMs: number; brakeMs: number;
  /** Lo último calculado: en un mismo cuadro la piden la cámara, el modelo y las fichas. */
  last?: { ms: number; position: TruckPosition } | undefined;
}
type Pace = Pick<Move, 'durationMs' | 'v0' | 'cruise' | 'rampMs' | 'brakeMs'>;
const HALT: Pace = { durationMs: 0, v0: 0, cruise: 0, rampMs: 0, brakeMs: 0 };

/** Recorre `total` metros en `durationMs` sin tirones: arranca con la velocidad que traía, la cambia de a poco y termina frenando. */
function pace(total: number, durationMs: number, v0: number, ramp: number, brakeMs: number): Pace {
  if (durationMs <= 0) return HALT;
  const brake = Math.min(brakeMs, durationMs * 0.9), rampMs = Math.min(ramp * durationMs, durationMs - brake);
  // Le queda menos de lo que andaría solo con el envión: tiene que empezar más despacio.
  const start = Math.max(0, Math.min(v0, (1.8 * total) / Math.max(1, rampMs)));
  return { durationMs, v0: start, rampMs, brakeMs: brake, cruise: (total - (start * rampMs) / 2) / (durationMs - rampMs / 2 - brake / 2) };
}
/** Curva suave de 0 a 1, y su área acumulada (0,5 al final). */
const soft = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const softArea = (x: number) => x ** 3 - x ** 4 / 2;
function distanceAt(m: Pace, t: number): number {
  const { v0, cruise, rampMs, brakeMs, durationMs } = m;
  if (t < rampMs) return v0 * t + (cruise - v0) * rampMs * softArea(t / rampMs);
  const flat = durationMs - brakeMs, before = ((v0 + cruise) / 2) * rampMs;
  if (t <= flat) return before + cruise * (t - rampMs);
  const x = Math.min(1, (t - flat) / brakeMs);
  return before + cruise * (flat - rampMs) + cruise * brakeMs * (x - softArea(x));
}
function speedAt(m: Pace, t: number): number {
  if (t < 0 || t >= m.durationMs) return 0;
  if (t < m.rampMs) return m.v0 + (m.cruise - m.v0) * soft(t / m.rampMs);
  return m.cruise * (1 - soft((t - m.durationMs + m.brakeMs) / m.brakeMs));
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
  onPosition?: (id: string, /** Las esquinas por donde pasó y, al final, dónde está. */ path: Pt[], known: boolean) => void;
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
      const to: Pt = t.road?.at(-1) ?? [t.lon!, t.lat!];
      const gpsMs = t.gpsTime ? Date.parse(t.gpsTime) : NaN;
      const prev = this.#moves.get(t.truckId);
      const end = prev?.path.at(-1);
      if (prev && end![0] === to[0] && end![1] === to[1]) {
        // Misma posición: si hay un movimiento en curso, sigue hasta terminar.
        next.set(t.truckId, { ...prev, last: undefined, gpsMs, toHeading: t.headingDeg, toFacing: t.stopped || nowMs < prev.startMs + prev.durationMs ? prev.toFacing ?? t.headingDeg : t.headingDeg ?? prev.toFacing });
        continue;
      }
      const from = prev ? at(prev, nowMs) : null;
      const elapsed = prev ? gpsMs - prev.gpsMs : NaN;
      const known = elapsed > 0 && elapsed <= MAX_ANIMATED_GAP_MS && approxMeters(from!, { lon: to[0], lat: to[1] }) <= MAX_ANIMATED_M;
      const via = known && t.road ? roadFrom(t.road, end!) : [];
      opts.onPosition?.(t.truckId, [...via, to], known);
      const animated = known && opts.animate(from!, { lon: to[0], lat: to[1] });
      const course = known && metersBetween(end!, to) > MIN_COURSE_M ? bearing(end!, to) : null;
      // Quieto, el rumbo del GPS gira solo: vale el que traía.
      const reported = (t.stopped ? from?.facing : null) ?? t.headingDeg ?? course ?? from?.facing ?? null;
      const path = animated ? [[from!.lon, from!.lat] as Pt, ...remaining(prev!, nowMs), ...via, to] : [to];
      const cum = lengths(path), total = cum.at(-1)!, v0 = animated ? speedAt(prev!, nowMs - prev!.startMs) : 0;
      // Cuánto tardaría en parar desde la velocidad que trae.
      const halt = Math.min(STOP_MAX_MS, Math.max(STOP_MIN_MS, v0 > 0 ? (1.6 * total) / v0 : 2_500));
      const durationMs = !animated ? 0 : t.stopped ? halt : Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, elapsed * SLACK));
      next.set(t.truckId, {
        path, cum, gpsMs, startMs: nowMs, ...pace(total, durationMs, v0, t.stopped ? STOP_RAMP : RAMP, durationMs * (t.stopped ? STOP_BRAKE : BRAKE)),
        fromHeading: from?.headingDeg ?? null, toHeading: t.headingDeg, fromFacing: from?.facing ?? null, toFacing: endFacing(path, cum, reported),
      });
    }
    this.#moves = next;
  }

  /** Posición a dibujar, o null si nunca informó una válida. */
  position(truckId: string, nowMs: number): TruckPosition | null {
    const m = this.#moves.get(truckId);
    if (!m) return null;
    if (m.last?.ms !== nowMs) m.last = { ms: nowMs, position: at(m, nowMs) };
    return m.last!.position;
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
    const path: Pt[] = [[p.lon, p.lat], ...ahead.slice(0, -1), to], cum = lengths(path);
    this.#moves.set(truckId, {
      ...m, last: undefined, path, cum, startMs: nowMs, ...pace(cum.at(-1)!, left, speedAt(m, nowMs - m.startMs), RAMP, m.brakeMs),
      fromHeading: p.headingDeg, fromFacing: p.facing, toFacing: endFacing(path, cum, m.toFacing),
    });
  }

  /** Dirección del recorrido, para el que no informó rumbo ni se movió todavía. */
  orient(truckId: string, deg: number | null): void {
    const m = this.#moves.get(truckId);
    if (m && m.toFacing === null) { m.toFacing = m.fromFacing = deg; m.last = undefined; }
  }

  /** Lleva todo a la última posición recibida. */
  settle(): void {
    for (const m of this.#moves.values()) Object.assign(m, HALT, { last: undefined });
  }
}

function lengths(path: readonly Pt[]): number[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + metersBetween(path[i - 1]!, path[i]!));
  return cum;
}

type Path = Pick<Move, 'path' | 'cum'>;
/** Punto a `d` metros del comienzo. */
function along(m: Path, d: number): Pt {
  const goal = Math.min(m.cum.at(-1)!, Math.max(0, d));
  let i = 1;
  while (i < m.cum.length - 1 && m.cum[i]! < goal) i++;
  const [a, b, len] = [m.path[i - 1]!, m.path[i]!, m.cum[i]! - m.cum[i - 1]!];
  const f = len > 0 ? (goal - m.cum[i - 1]!) / len : 1;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
/** Lo mismo, con las esquinas redondeadas. En las puntas pasa exactamente por ellas. */
function rounded(m: Path, d: number): Pt {
  const r = Math.min(ROUND_M, d, m.cum.at(-1)! - d);
  if (r <= 0) return along(m, d);
  return blend(m, d, r, ROUND_AT);
}
/** Dónde se mira la calle, y cuánto pesa cada punto: más el del medio, así una esquina entra y sale de a poco. */
const ROUND_AT = [[-1, 1], [-0.75, 3], [-0.5, 5], [-0.25, 7], [0, 8], [0.25, 7], [0.5, 5], [0.75, 3], [1, 1]] as const;
const AHEAD_AT = [[0.1, 1], [0.35, 2], [0.65, 2], [1, 1]] as const;
function blend(m: Path, d: number, r: number, at: readonly (readonly [number, number])[]): Pt {
  let x = 0, y = 0, sum = 0;
  for (const [k, weight] of at) { const p = along(m, d + k * r); x += p[0] * weight; y += p[1] * weight; sum += weight; }
  return [x / sum, y / sum];
}
const courseAt = (m: Path, d: number) => bearing(blend(m, d, -LOOK_M, AHEAD_AT), blend(m, d, LOOK_M, AHEAD_AT));
/** Queda apuntando hacia donde venía andando. Si casi no se movió, vale lo informado. */
function endFacing(path: Pt[], cum: number[], reported: number | null): number | null {
  const total = cum.at(-1)!;
  return total < 2 * MIN_COURSE_M ? reported : courseAt({ path, cum }, total);
}
/** En marcha apunta hacia donde va la calle, y entra a ese rumbo de a poco: dobla en la curva y no de costado. */
function facingAt(m: Move, t: number, d: number): number | null {
  const total = m.cum.at(-1)!;
  if (total < 2 * MIN_COURSE_M) return lerpHeading(m.fromFacing, m.toFacing, soft(t / m.durationMs));
  return lerpHeading(m.fromFacing, courseAt(m, d), soft(t / Math.min(ENTER_MS, m.durationMs)));
}

function remaining(m: Move, nowMs: number): Pt[] {
  const t = nowMs - m.startMs;
  if (t >= m.durationMs) return [];
  const d = distanceAt(m, Math.max(0, t));
  // Pegado a una esquina ya la está doblando: volver hasta la punta sería un quiebre.
  return m.path.filter((_, i) => i === m.path.length - 1 || (i > 0 && m.cum[i]! > d + 1));
}

function at(m: Move, nowMs: number): TruckPosition {
  const t = Math.max(0, nowMs - m.startMs);
  if (t >= m.durationMs) { const p = m.path.at(-1)!; return { lon: p[0], lat: p[1], headingDeg: m.toHeading, facing: m.toFacing }; }
  const d = distanceAt(m, t), [lon, lat] = rounded(m, d);
  return { lat, lon, headingDeg: lerpHeading(m.fromHeading, m.toHeading, t / m.durationMs), facing: facingAt(m, t, d) };
}
