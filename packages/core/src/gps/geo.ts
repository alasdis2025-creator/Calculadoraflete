export interface LatLon { lat: number; lon: number }

const RAD = Math.PI / 180;
const EARTH_MEAN_M = 6371008.8;
const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;

/** Distancia sobre la esfera media. Para medir recorridos usar `groundM`. */
export function haversineM(a: LatLon, b: LatLon): number {
  const s1 = Math.sin(((b.lat - a.lat) * RAD) / 2);
  const s2 = Math.sin(((b.lon - a.lon) * RAD) / 2);
  const h = s1 * s1 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * s2 * s2;
  return 2 * EARTH_MEAN_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Desplazamiento este/norte en metros con los radios WGS84 de la latitud media. Válido para tramos de hasta ~1°. */
export function offsetM(from: LatLon, to: LatLon): { x: number; y: number } {
  const mid = ((from.lat + to.lat) / 2) * RAD;
  const s = Math.sin(mid);
  const w = 1 - WGS84_E2 * s * s;
  const n = WGS84_A / Math.sqrt(w);
  return {
    x: (to.lon - from.lon) * RAD * n * Math.cos(mid),
    y: ((to.lat - from.lat) * RAD * n * (1 - WGS84_E2)) / w,
  };
}

/**
 * Distancia sobre el elipsoide WGS84. A la latitud de Paraguay la esfera infla ~0,38 % los tramos
 * norte-sur y achica ~0,17 % los este-oeste: más de 1 km en un viaje de 300 km.
 */
export function groundM(a: LatLon, b: LatLon): number {
  if (Math.abs(a.lat - b.lat) > 1 || Math.abs(a.lon - b.lon) > 1) return haversineM(a, b);
  const { x, y } = offsetM(a, b);
  return Math.hypot(x, y);
}

/** Distancia de un punto al segmento a-b, en el plano local de `a`. */
function segmentDistanceM(p: LatLon, a: LatLon, b: LatLon): number {
  const q = offsetM(a, p);
  const s = offsetM(a, b);
  const len2 = s.x * s.x + s.y * s.y;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, (q.x * s.x + q.y * s.y) / len2));
  return Math.hypot(q.x - k * s.x, q.y - k * s.y);
}

/** Douglas-Peucker. Solo para dibujar (y para reconocer esquinas dentro de un tramo corto), nunca para medir un viaje. */
export function simplify<T extends LatLon>(points: T[], toleranceM: number): T[] {
  if (points.length <= 2 || !(toleranceM > 0)) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const pending: [number, number][] = [[0, points.length - 1]];
  for (let range = pending.pop(); range; range = pending.pop()) {
    const [i, j] = range;
    let worst = toleranceM;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = segmentDistanceM(points[k]!, points[i]!, points[j]!);
      if (d > worst) { worst = d; at = k; }
    }
    if (at > 0) { keep[at] = 1; pending.push([i, at], [at, j]); }
  }
  return points.filter((_, i) => keep[i] === 1);
}
