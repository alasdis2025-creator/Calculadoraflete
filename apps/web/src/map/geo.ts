export interface LatLon { lat: number; lon: number; }

const RAD = Math.PI / 180;
const EARTH_M = 6_371_008.8;

export function isValidPosition(lat: number | null, lon: number | null): boolean {
  return lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180;
}

/** Distancia aproximada, válida para distancias cortas. Solo decide animaciones: nunca se muestra ni se liquida. */
export function approxMeters(a: LatLon, b: LatLon): number {
  const x = (b.lon - a.lon) * RAD * Math.cos(((a.lat + b.lat) / 2) * RAD);
  return Math.hypot(x, (b.lat - a.lat) * RAD) * EARTH_M;
}

/** Metros por píxel de MapLibre (teselas de 512 px). */
export function metersPerPixel(lat: number, zoom: number): number {
  return (2 * Math.PI * EARTH_M * Math.cos(lat * RAD)) / (512 * 2 ** zoom);
}

/** Anillo cerrado, antihorario, en [lon, lat]. */
export function circleRing(lat: number, lon: number, radiusM: number, steps = 48): [number, number][] {
  const dLat = radiusM / EARTH_M / RAD;
  const dLon = dLat / Math.cos(lat * RAD);
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** Caja [oeste, sur, este, norte], o null sin coordenadas válidas. */
export function boundsOf(points: Iterable<LatLon>): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  for (const { lat, lon } of points) {
    if (!isValidPosition(lat, lon)) continue;
    box = box
      ? [Math.min(box[0], lon), Math.min(box[1], lat), Math.max(box[2], lon), Math.max(box[3], lat)]
      : [lon, lat, lon, lat];
  }
  return box;
}

/** Latitud en Mercator, en grados equivalentes: en el ecuador vale lo mismo que la longitud. */
export function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / RAD;
}

export function latFromMercatorY(y: number): number {
  return (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;
}
