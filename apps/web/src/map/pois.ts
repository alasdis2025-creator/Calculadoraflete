import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Feature, FeatureCollection, Point } from 'geojson';
import type { PoiKind, PoiPoint } from './types.ts';

/** Trazos de Lucide (ISC), en una caja de 24 × 24. Los colores no repiten los de estado de los camiones. */
export const POI: Record<PoiKind, { label: string; color: string; paths: string[] }> = {
  COMBUSTIBLE: { label: 'Combustible', color: '#EA580C', paths: ['M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5', 'M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16', 'M2 21h13', 'M3 9h11'] },
  TALLER: { label: 'Talleres', color: '#6D5BD0', paths: ['M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z'] },
  SALUD: { label: 'Salud', color: '#DB2777', paths: ['M12 5v14', 'M5 12h14'] },
  POLICIA: { label: 'Policía', color: '#2563EB', paths: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'] },
  COMIDA: { label: 'Comida', color: '#A16207', paths: ['M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2', 'M7 2v20', 'M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7'] },
};
export const POI_KINDS = Object.keys(POI) as PoiKind[];
export const poiIcon = (k: PoiKind) => `alas-poi-${k}`;
const SOLID = 'alas-poi3d-';
/** Imagen 3D de cada punto: ancho, alto, píxeles por píxel de pantalla y a qué altura está el centro de la base. */
export const POI_ART = { w: 132, h: 156, ratio: 3, foot: 126 };
/** Cambia los puntos planos por los 3D. Van con otro nombre: así los planos quedan si el 3D no se pudo dibujar. */
export function showPoiArt(map: MapLibreMap, layer: string, art: Record<PoiKind, ImageData>): void {
  for (const k of POI_KINDS) if (!map.hasImage(SOLID + k)) map.addImage(SOLID + k, art[k], { pixelRatio: POI_ART.ratio });
  map.setLayoutProperty(layer, 'icon-image', ['concat', SOLID, ['get', 'kind']]);
  // El centro de la base queda en el lugar exacto.
  map.setLayoutProperty(layer, 'icon-offset', [0, (POI_ART.h / 2 - POI_ART.foot) / POI_ART.ratio]);
  map.setLayoutProperty(layer, 'icon-size', ['interpolate', ['linear'], ['zoom'], 8, 0.6, 12, 0.86, 16, 1.15]);
}
/** Imágenes que usa el mapa base; se dibujan acá para no depender de las de otro servidor. */
export const CITY_DOT = 'alas-osm-punto';
export const ROAD_SHIELD = 'alas-escudo';

export function poiFeatures(points: readonly PoiPoint[]): FeatureCollection<Point, Omit<PoiPoint, 'lat' | 'lon'> & { icon: string }> {
  return { type: 'FeatureCollection', features: points.map(({ lat, lon, ...p }): Feature<Point, Omit<PoiPoint, 'lat' | 'lon'> & { icon: string }> => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { ...p, icon: poiIcon(p.kind) } })) };
}

export function drawIcon(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) return null;
  paint(c);
  return c.getImageData(0, 0, width, height);
}

export function addBaseIcons(map: MapLibreMap, night: boolean): void {
  const put = (id: string, image: ImageData | null, options: Parameters<MapLibreMap['addImage']>[2] = {}) => { if (image && !map.hasImage(id)) map.addImage(id, image, { pixelRatio: 2, ...options }); };
  for (const kind of POI_KINDS) {
    put(poiIcon(kind), drawIcon(48, 48, (c) => {
      c.beginPath(); c.arc(24, 24, 21, 0, Math.PI * 2);
      c.fillStyle = POI[kind].color; c.fill();
      c.lineWidth = 4; c.strokeStyle = night ? '#0E1D33' : '#ffffff'; c.stroke();
      c.translate(12, 12); // la caja de 24 queda centrada
      c.lineWidth = 2.2; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#ffffff';
      for (const d of POI[kind].paths) c.stroke(new Path2D(d));
    }));
  }
  put(CITY_DOT, drawIcon(16, 16, (c) => {
    c.beginPath(); c.arc(8, 8, 5, 0, Math.PI * 2);
    c.fillStyle = night ? '#0E1D33' : '#ffffff'; c.fill();
    c.lineWidth = 3; c.strokeStyle = night ? '#C4D2E6' : '#34495E'; c.stroke();
  }));
  // Se estira a lo ancho según el número; las esquinas quedan iguales.
  put(ROAD_SHIELD, drawIcon(40, 36, (c) => {
    c.beginPath(); c.roundRect(2, 2, 36, 32, 9);
    c.fillStyle = night ? '#1B3354' : '#ffffff'; c.fill();
    c.lineWidth = 3; c.strokeStyle = night ? '#73B1CF' : '#0D5B83'; c.stroke();
  }), { stretchX: [[14, 26]], stretchY: [[14, 22]], content: [8, 6, 32, 30] });
}
