import { haversineM } from './gps/geo.ts';

/** Enlaces gratis a Google Maps y Waze: sin clave ni cuenta. Abren la app si está instalada; si no, la web. */
export interface LatLon { lat: number; lon: number }
/** Destino para abrir: coordenadas del lugar o, si no hay, el texto que se escribió. */
export type MapTarget = LatLon | string;
const at = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

export function mapTarget(lat: number | null | undefined, lon: number | null | undefined, text: string | null | undefined): MapTarget | null {
  if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
  // Solo el nombre puede llevar a otro país.
  return text?.trim() ? `${text.trim()}, Paraguay` : null;
}
/** Un lugar corrido unos metros se sigue llamando igual. Un punto que no tiene nombre propio lo busca de nuevo. `from` null: solo estaba escrito. */
export const sameName = (name: string, from: LatLon | null, to: LatLon): boolean => Boolean(name.trim()) && !/^(Cerca de |Punto en el mapa$)/.test(name) && (!from || haversineM(from, to) <= 400);
/** `from` ausente = desde donde está quien lo abre. */
export function googleMapsUrl(to: MapTarget, from?: LatLon | null): string {
  const q = new URLSearchParams({ api: '1', ...(from ? { origin: at(from) } : {}), destination: typeof to === 'string' ? to : at(to), travelmode: 'driving' });
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}
/** Waze sale siempre desde donde está quien lo abre: no admite otro origen. */
export function wazeUrl(to: MapTarget): string {
  const q = new URLSearchParams({ ...(typeof to === 'string' ? { q: to } : { ll: at(to) }), navigate: 'yes' });
  return `https://waze.com/ul?${q.toString()}`;
}
