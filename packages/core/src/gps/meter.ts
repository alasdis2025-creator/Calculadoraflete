import type { TrackingConfig } from '../types.ts';
import { groundM, simplify } from './geo.ts';

/** Punto reducido a lo que usa el motor. `acc` ya es la precisión efectiva; `t` en segundos. */
export interface Fix { id: string; t: number; lat: number; lon: number; acc: number; v: number | null }

/**
 * Odómetro GPS. Suma por tramos entre anclas y no punto a punto: el ruido de un camión parado no se
 * acumula, y uno lento suma igual en cuanto se aleja del ancla. Es un objeto plano: se guarda en JSON.
 */
export interface Meter {
  /** Metros confirmados. */
  sum: number;
  /** Hasta acá llega `sum`; el próximo tramo se mide desde acá. */
  anchor: Fix | null;
  last: Fix | null;
  /** Puntos desde el ancla, espaciados; sirven para no cortar las esquinas. */
  held: Fix[];
  heldCount: number;
  /** Primer punto de la racha fuera del radio, que todavía espera confirmación. */
  outside: Fix | null;
  /**
   * Detenido: posición promedio para reconocer la salida. `stepSq` suma los cuadrados de la distancia entre
   * muestras seguidas (`sample`): mide el ruido sin confundirlo con un avance lento, que agrandaría el radio
   * hasta no salir nunca.
   */
  still: { lat: number; lon: number; n: number; stepSq: number; sample: Fix } | null;
}

const HELD_MAX = 16;
const CENTER_MAX = 60;
/** Detenido, salir del radio exige sostenerlo este tiempo o alejarse al doble. Demora la suma, no la pierde. */
const LEAVE_STILL_S = 60;
/** Lo mismo cuando el propio GPS informa velocidad de detenido. */
const LEAVE_STILL_QUIET_S = 300;

export const newMeter = (sum = 0): Meter => ({ sum, anchor: null, last: null, held: [], heldCount: 0, outside: null, still: null });
export const cloneMeter = (m: Meter): Meter => ({ ...m, held: m.held.slice(), still: m.still && { ...m.still } });

/** Desplazamiento mínimo que se distingue del ruido entre dos posiciones. */
const significantM = (acc: number): number => Math.max(15, 1.5 * acc);

/**
 * El GPS mide la velocidad por Doppler, aparte de la posición: si dice "quieto", el desplazamiento necesita
 * más prueba. Solo demora la suma, para no perder kilómetros de un equipo que informe siempre 0.
 */
const isQuiet = (p: Fix, cfg: TrackingConfig): boolean => p.v !== null && p.v * 3.6 < cfg.stopSpeedKmh;

const average = (fixes: Fix[]): { lat: number; lon: number } => ({
  lat: fixes.reduce((s, f) => s + f.lat, 0) / fixes.length,
  lon: fixes.reduce((s, f) => s + f.lon, 0) / fixes.length,
});

/** Largo de un tramo respetando sus esquinas. Con muchos puntos intermedios se promedian vecinos para no medir su ruido. */
function pathM(from: Fix, between: Fix[], to: Fix): number {
  const side = Math.floor(between.length / 6);
  const inner = between.slice(side, between.length - side)
    .map((f, i) => (side === 0 ? f : { ...f, ...average(between.slice(i, i + 2 * side + 1)) }));
  // Una esquina es un desvío mayor que el ruido: el del vértice, que baja al promediar, más el de los dos extremos.
  const noise = Math.sqrt((1 / (2 * side + 1) + 0.5) / 1.5);
  const corners = simplify([from, ...inner, to], Math.max(10, 2 * Math.max(from.acc, to.acc) * noise));
  let sum = 0;
  for (let i = 1; i < corners.length; i++) sum += groundM(corners[i - 1]!, corners[i]!);
  return sum;
}

function stillRadiusM(still: Meter['still'], acc: number, cfg: TrackingConfig): number {
  const r = Math.max(cfg.stopRadiusM, 2.5 * acc);
  // Si el equipo declara mejor precisión que la real, manda la dispersión observada.
  return still && still.n >= 5 ? Math.max(r, 4 * Math.sqrt(still.stepSq / (4 * (still.n - 1)))) : r;
}

export function isStillNoise(m: Meter, p: Fix, cfg: TrackingConfig): boolean {
  return m.still !== null && groundM(m.still, p) <= stillRadiusM(m.still, p.acc, cfg);
}

function hold(m: Meter, p: Fix, spacingS: number): void {
  m.heldCount++;
  const prev = m.held[m.held.length - 1];
  if (prev && p.t - prev.t < spacingS) return;
  m.held.push(p);
  if (m.held.length > HELD_MAX) m.held.shift();
}

function moveAnchor(m: Meter, p: Fix): void {
  m.anchor = p;
  m.held = [];
  m.heldCount = 0;
  m.outside = null;
  m.still = null;
}

function advance(m: Meter, p: Fix): void {
  m.sum += pathM(m.anchor!, m.held, p);
  moveAnchor(m, p);
}

export function feed(m: Meter, p: Fix, cfg: TrackingConfig): void {
  m.last = p;
  if (!m.anchor) moveAnchor(m, p);
  else if (m.still) feedStill(m, m.still, p, cfg);
  else feedMoving(m, m.anchor, p, cfg);
}

/** A velocidad de detención se tarda esto en salir del radio; quien no salió está detenido. */
const crossingS = (radiusM: number, cfg: TrackingConfig): number => radiusM / (Math.max(1, cfg.stopSpeedKmh) / 3.6);

function feedMoving(m: Meter, a: Fix, p: Fix, cfg: TrackingConfig): void {
  const acc = Math.max(p.acc, a.acc);
  // Tramos más largos cuanto peor la precisión: el ruido lateral infla menos.
  const hop = Math.max(cfg.stopRadiusM, 5 * acc);
  const d = groundM(a, p);
  if (d > hop) {
    const confirmed = m.outside !== null && groundM(m.outside, p) <= Math.max(d, groundM(a, m.outside));
    if (isQuiet(p, cfg) ? d > 3 * hop : confirmed || d > 1.5 * hop) { advance(m, p); return; }
    m.outside = p;
  } else {
    m.outside = null;
  }
  hold(m, p, crossingS(hop, cfg) / HELD_MAX);

  const still = stillRadiusM(null, acc, cfg);
  if (d > still || p.t - a.t < crossingS(still, cfg) || m.heldCount < 3) return;
  // Pasa a detenido: el centro sale de la segunda mitad, cuando ya había llegado.
  const half = Math.floor(m.held.length / 2);
  const tail = m.held.slice(half);
  const center: Fix = { ...p, ...average(tail) };
  if (groundM(a, center) > significantM(a.acc)) {
    m.held = m.held.slice(0, half);
    advance(m, center);
  } else {
    moveAnchor(m, a);
  }
  const stepSq = tail.slice(1).reduce((s, q, i) => s + groundM(tail[i]!, q) ** 2, 0);
  m.still = { lat: center.lat, lon: center.lon, n: tail.length, stepSq, sample: tail[tail.length - 1]! };
}

function feedStill(m: Meter, still: NonNullable<Meter['still']>, p: Fix, cfg: TrackingConfig): void {
  const r = stillRadiusM(still, p.acc, cfg);
  const d = groundM(still, p);
  const spacingS = crossingS(r, cfg) / HELD_MAX;
  if (d > r) {
    const quiet = isQuiet(p, cfg);
    if (m.outside && (d > (quiet ? 3 : 2) * r || p.t - m.outside.t >= (quiet ? LEAVE_STILL_QUIET_S : LEAVE_STILL_S))) { advance(m, p); return; }
    m.outside ??= p;
    hold(m, p, spacingS);
    return;
  }
  m.outside = null;
  if (d < r / 2) m.held = [];
  else hold(m, p, spacingS);
  if (still.n >= CENTER_MAX || p.t - still.sample.t < spacingS) return;
  const n = still.n + 1;
  m.still = {
    lat: still.lat + (p.lat - still.lat) / n, lon: still.lon + (p.lon - still.lon) / n, n,
    stepSq: still.stepSq + groundM(still.sample, p) ** 2, sample: p,
  };
}

/** Total con el tramo en curso todavía sin confirmar. */
export function totalM(m: Meter): number {
  const { anchor: a, last: p } = m;
  if (!a || !p || m.still || groundM(a, p) <= significantM(Math.max(a.acc, p.acc))) return m.sum;
  return m.sum + pathM(a, m.held.filter((q) => q.id !== p.id), p);
}
