import type { LatLon } from './links.ts';

/** Trayecto sugerido hasta el destino. Lo usan el panel y la app. Es una guía: los km del viaje los pone siempre el GPS. */
export interface RoutePath { distanceM: number; durationS: number; line: [lon: number, lat: number][] }
export interface Route extends RoutePath { /** Metros desde el comienzo hasta cada punto. */ cum: number[] }
export interface OnRoute { /** Metros andados sobre la ruta. */ m: number; /** Metros de distancia a la ruta. */ off: number }

const DEG_M = 111_195;
const apart = (a: [number, number], b: [number, number]) => Math.hypot((b[0] - a[0]) * DEG_M * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180)), (b[1] - a[1]) * DEG_M);

export function measured(r: RoutePath): Route {
  const cum = [0]; for (let i = 1; i < r.line.length; i++) cum.push(cum[i - 1]! + apart(r.line[i - 1]!, r.line[i]!));
  return { distanceM: r.distanceM, durationS: r.durationS, line: r.line, cum };
}
/** Por dónde va. Donde la ruta pasa dos veces por el mismo lugar vale lo más cerca de lo ya andado. */
export function progress(r: Route, p: LatLon, from = 0): OnRoute {
  const kx = Math.cos((p.lat * Math.PI) / 180) * DEG_M; let best: OnRoute = { m: from, off: Infinity }, score = Infinity;
  for (let i = 1; i < r.line.length; i++) {
    const ax = (r.line[i - 1]![0] - p.lon) * kx, ay = (r.line[i - 1]![1] - p.lat) * DEG_M, dx = (r.line[i]![0] - p.lon) * kx - ax, dy = (r.line[i]![1] - p.lat) * DEG_M - ay, l2 = dx * dx + dy * dy, k = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + dx * k, ay + dy * k), m = r.cum[i - 1]! + (r.cum[i]! - r.cum[i - 1]!) * k, s = off + Math.min(60, Math.abs(m - from) / 100);
    if (s < score) { score = s; best = { m, off }; }
  }
  return best;
}
/** Lo que falta, desde `m` metros. */
export function ahead(r: Route, m: number): [number, number][] {
  const total = r.cum.at(-1)!; if (m <= 0) return r.line; if (m >= total) return r.line.slice(-1);
  let a = 1, z = r.cum.length - 1; while (a < z) { const q = (a + z) >> 1; if (r.cum[q]! <= m) a = q + 1; else z = q; }
  const [x0, y0] = r.line[a - 1]!, [x1, y1] = r.line[a]!, l = r.cum[a]! - r.cum[a - 1]!, k = l ? (m - r.cum[a - 1]!) / l : 0;
  return [[x0 + (x1 - x0) * k, y0 + (y1 - y0) * k], ...r.line.slice(a)];
}
/** Más lejos que esto de la línea ya no es el error del GPS: se fue por otro lado. */
export const strayed = (off: number, accuracyM: number | null): boolean => off > Math.max(70, (accuracyM ?? 0) * 2);
/** Con menos que esto ya llegó: no hay nada que guiar. */
export const ARRIVED_M = 60;

/** Color del trayecto dibujado hasta `k` (0 a 1), más intenso en el camión y más claro en el destino. Expresión de estilo de MapLibre. */
export function guideColor(k: number, night: boolean, edge = false): unknown[] {
  const [a, b] = edge ? (night ? [[11, 24, 48], [11, 24, 48]] : [[255, 255, 255], [255, 255, 255]]) : night ? [[88, 178, 232], [142, 206, 240]] : [[58, 143, 196], [118, 184, 224]];
  const at = (t: number, alpha: number) => `rgba(${a!.map((v, i) => Math.round(v + (b![i]! - v) * t)).join(',')},${alpha})`, head = ['interpolate', ['linear'], ['line-progress'], 0];
  if (k >= 1) return [...head, at(0, 1), 1, at(1, 1)];
  const on = k > 0 ? 1 : 0, tip = Math.min(0.998, Math.max(0.0002, k)), end = Math.min(0.9995, tip * 1.15 + 0.004);
  return [...head, at(0, on), tip, at(tip, on), end, at(end, 0), 1, at(1, 0)];
}
