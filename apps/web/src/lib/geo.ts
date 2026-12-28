import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './session.tsx';
import { approxMeters } from '../map/geo.ts';
import type { LiveTruck, PoiKind, PoiPoint } from './types.ts';

export type GeoKind = PoiKind | 'CIUDAD' | 'PUEBLO' | 'BARRIO' | 'CALLE' | 'DIRECCION' | 'OTRO';
export interface GeoPlace { id: string; name: string; kind: GeoKind; detail: string; lat: number; lon: number }
export const GEO_KIND: Record<GeoKind, string> = {
  CIUDAD: 'Ciudad', PUEBLO: 'Pueblo', BARRIO: 'Barrio', CALLE: 'Calle', DIRECCION: 'Dirección', OTRO: 'Lugar',
  COMBUSTIBLE: 'Combustible', TALLER: 'Taller', SALUD: 'Salud', POLICIA: 'Policía', COMIDA: 'Comida',
};
/** Qué tan cerca conviene mirar cada cosa. */
export const zoomFor = (k: GeoKind) => ({ CIUDAD: 12, PUEBLO: 13, BARRIO: 14, CALLE: 15 } as Partial<Record<GeoKind, number>>)[k] ?? 16;

export const useGeoSearch = (text: string, near: () => { lat: number; lon: number } | null) => useQuery({
  queryKey: ['geo', text], enabled: text.length >= 2, staleTime: 300_000, placeholderData: keepPreviousData,
  queryFn: ({ signal }) => { const n = near(); return api.get<{ ready: boolean; items: GeoPlace[] }>('/geo/search', { q: text, ...(n ? { lat: n.lat.toFixed(3), lon: n.lon.toFixed(3) } : {}) }, signal); },
});
export const usePois = (enabled: boolean) => useQuery({
  queryKey: ['geo-pois'], enabled, staleTime: Infinity,
  queryFn: ({ signal }) => api.get<{ items: Partial<Record<PoiKind, [number, number, string, string][]>> }>('/geo/pois', undefined, signal)
    .then(({ items }) => Object.entries(items).flatMap(([kind, list]) => list.map(([lon, lat, name, detail]): PoiPoint => ({ kind: kind as PoiKind, lat, lon, name, detail })))),
});

/** Los más cercanos en línea recta: por la ruta siempre es más. */
export function nearestTrucks(trucks: readonly LiveTruck[], to: { lat: number; lon: number }, limit = 3): { truck: LiveTruck; meters: number }[] {
  return trucks.flatMap((truck) => (truck.lat === null || truck.lon === null ? [] : [{ truck, meters: approxMeters({ lat: truck.lat, lon: truck.lon }, to) }]))
    .sort((a, b) => a.meters - b.meters).slice(0, limit);
}
