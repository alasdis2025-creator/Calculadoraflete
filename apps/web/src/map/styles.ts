/// <reference types="vite/client" />
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { PARAGUAY_RING } from './paraguay.ts';
import { ONE_WAY, PLACE_CLASSES, TREES, placeIcon } from './place-icons.ts';
import { CITY_DOT, ROAD_SHIELD } from './pois.ts';
import { SERVER } from '../lib/api.ts';
import type { MapStyleId, MapStyleOption } from './types.ts';

export type DrawableStyle = MapStyleId;

/**
 * Del estilo publicado se toman las teselas y las fuentes de letra; las capas son propias. Para pasar a un servidor
 * propio, VITE_MAP_STYLE_URL apunta a un estilo con una fuente vectorial de esquema OpenMapTiles.
 */
const CUSTOM_URL: string | undefined = (import.meta.env['VITE_MAP_STYLE_URL'] as string | undefined)?.trim() || undefined;
export const usesOwnServer = CUSTOM_URL !== undefined;
export const STYLE_URL = CUSTOM_URL ?? 'https://tiles.openfreemap.org/styles/liberty';

export const MAP_STYLES: MapStyleOption[] = [
  { id: 'estandar', label: 'Estándar', available: true },
  { id: 'oscuro', label: 'Oscuro', available: true },
  { id: 'navegacion', label: 'Navegación', available: true },
  { id: 'satelital', label: 'Satelital', available: false, reason: 'Falta la clave del satélite.' },
];
/** Las fotos del satélite, cuando la empresa cargó su clave. Las da el servidor después de ingresar. */
export interface Satellite { tiles: string; maxzoom: number; attribution: string }
let satellite: Satellite | null = null;
/** Devuelve si cambió. */
export function setSatellite(next: Satellite | null): boolean {
  if (next?.tiles === satellite?.tiles) return false;
  satellite = next;
  const option = MAP_STYLES.find((o) => o.id === 'satelital')!;
  option.available = !!next; if (next) delete option.reason; else option.reason = 'Falta la clave del satélite.';
  return true;
}

/** Estilo que se puede dibujar y, si no es el pedido, por qué. */
export function resolveStyle(id: MapStyleId): { id: DrawableStyle; notice: string | null } {
  if (id !== 'satelital' || satellite) return { id, notice: null };
  return { id: 'estandar', notice: MAP_STYLES.find((o) => o.id === id)?.reason ?? null };
}

export const BUILDINGS_3D = 'alas-edificios-3d';
/** Las casas que le faltan al mapa base. */
export const HOUSES_3D = 'alas-casas-3d';
/** Negocios e instituciones del mapa base. Se pueden tocar. */
export const REFERENCES = 'alas-referencias';
/** Los que se suman de datos abiertos. También se pueden tocar. */
export const SHOPS = 'alas-negocios';
const DETAIL = 'alas-detalle';
/** Nombre de lugar con menos prioridad: lo que se ponga debajo cede ante todos los nombres. */
export const FIRST_PLACE_LABEL = 'alas-lugar-osm-barrio';

interface Palette {
  land: string; urban: string; green: string; water: string; road: string; roadEdge: string; national: string; nationalEdge: string;
  building: string; building3d: string; border: string; borderOpacity: number; departmentOpacity: number;
  /** Predios: escuelas, hospitales, canchas, industria. */ campus: string; dirt: string; shore: string; tall: string; shadow: string; soft: string; waterText: string;
  text: string; halo: string; ref: string; /** Velo sobre lo que queda fuera de Paraguay. */ veil: string;
}

/** Maqueta monocroma: todo en la gama lavanda, y el color queda para los camiones. */
const LIGHT: Palette = {
  land: '#DCE3F4', urban: '#E3E9F7', green: '#D7E1EF', water: '#C6D2EC', road: '#FFFFFF', roadEdge: '#C3CEE6', national: '#FFFFFF', nationalEdge: '#A9B9DB',
  building: '#BDD3F4', building3d: '#A9CAF7', border: '#0D5B83', borderOpacity: 0.55, departmentOpacity: 0.22,
  campus: '#D3DDF1', dirt: '#F4F6FC', shore: '#AFC0E2', tall: '#86B1EE', shadow: '#5F78A8', soft: '#5E7191', waterText: '#5877AE',
  text: '#34495E', halo: '#EDF1FA', ref: '#0D5B83', veil: '#E6EBF4',
};
const NIGHT: Palette = {
  land: '#15263F', urban: '#21395C', green: '#173240', water: '#1C4A70', road: '#5A7499', roadEdge: '#0C192C', national: '#9DB0CC', nationalEdge: '#0C192C',
  building: '#2D4C76', building3d: '#3A659F', border: '#8C9DBA', borderOpacity: 0.7, departmentOpacity: 0.36,
  campus: '#294468', dirt: '#4A6385', shore: '#2B6190', tall: '#5A8BC9', shadow: '#050C18', soft: '#A6B9D2', waterText: '#8FBFE3',
  text: '#E6EEF8', halo: '#0D1A2D', ref: '#D4E8F1', veil: '#0F1C30',
};
/** Misma base, con las rutas en color para seguirlas de un vistazo. */
const NAVIGATION: Palette = { ...LIGHT, roadEdge: '#AFBEDD', national: '#FFC46B', nationalEdge: '#B7791F' };
/** Sobre la foto: los nombres en claro con borde oscuro, y las rutas apenas marcadas. */
const PHOTO: Palette = { ...NIGHT, land: '#1B2A38', road: '#FFFFFF', roadEdge: '#0C192C', national: '#FFFFFF', border: '#FFFFFF', departmentOpacity: 0.4, text: '#FFFFFF', halo: '#0B1727', soft: '#E4ECF6', waterText: '#CDE6F8', ref: LIGHT.ref };
const PALETTE: Record<DrawableStyle, Palette> = { estandar: LIGHT, oscuro: NIGHT, navegacion: NAVIGATION, satelital: PHOTO };
/** Lo que la foto ya muestra no se dibuja encima. */
const IN_PHOTO = /^alas-(vegetacion|parques|urbano|predios|arbolado|rios|arroyos|agua|costa|aeropuerto|pistas|edificios.*|casas.*|puente.*|carriles|ruta-tierra.*|ruta-(huellas|servicio|calles|terciarias)(-borde)?)$/;

/** Nombre en español si OpenStreetMap lo tiene; si no, el nombre local. */
const SPANISH_NAME: ExpressionSpecification = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name']];
const REGULAR = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];
/** Dos rutas que comparten camino vienen como "PY08;PY21". */
const ROAD_REF: ExpressionSpecification = ['let', 'corte', ['index-of', ';', ['get', 'ref']],
  ['case', ['>=', ['var', 'corte'], 0], ['concat', ['slice', ['get', 'ref'], 0, ['var', 'corte']], ' · ', ['slice', ['get', 'ref'], ['+', ['var', 'corte'], 1]]], ['get', 'ref']]];
const PARAGUAY = { type: 'Polygon' as const, coordinates: [PARAGUAY_RING] };
/** Los lugares de afuera quedan como referencia, más tenues. */
const FADE_ABROAD: ExpressionSpecification = ['case', ['within', PARAGUAY], 1, 0.45];

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.4], ['zoom'], ...stops] as unknown as ExpressionSpecification;
const fade = (from: number, to: number, opacity = 1): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], from, 0, to, opacity];
/** El ícono según el rubro. */
const PLACE_IMAGE = ['match', ['get', 'class'], ...(Object.entries(PLACE_CLASSES) as [keyof typeof PLACE_CLASSES, string[]][]).flatMap(([k, c]) => [c, placeIcon(k)]), ''] as unknown as ExpressionSpecification;
const DROP = ['interpolate', ['exponential', 2], ['zoom'], 14.5, ['literal', [1, 0.8]], 18, ['literal', [11, 8]]] as unknown as ExpressionSpecification;
const isLine: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const classIn = (...names: string[]): ExpressionSpecification => ['match', ['get', 'class'], names, true, false];
const borderLevel = (level: number): FilterSpecification => ['all', ['==', ['get', 'admin_level'], level], ['!=', ['get', 'maritime'], 1]];

/**
 * En Paraguay OSM las rutas nacionales son `trunk` o `motorway`, con ref "PY01", "PY02"…, y los departamentos son
 * `admin_level` 4 (comprobado en las teselas de OpenFreeMap del 20/12/2026). Anchos en píxeles por zoom.
 */
const ROADS: { id: string; classes: string[]; minzoom: number; national?: true; width: number[] }[] = [
  { id: 'huellas', classes: ['track'], minzoom: 13, width: [11, 0.5, 15, 1.6, 18, 5] },
  { id: 'servicio', classes: ['service'], minzoom: 14, width: [14, 0.8, 18, 7] },
  { id: 'calles', classes: ['minor'], minzoom: 12, width: [12, 0.6, 15, 4, 18, 14] },
  { id: 'terciarias', classes: ['tertiary'], minzoom: 9, width: [9, 0.6, 13, 3, 18, 17] },
  { id: 'secundarias', classes: ['primary', 'secondary'], minzoom: 6, width: [6, 0.6, 10, 2, 14, 5.5, 18, 21] },
  { id: 'nacionales', classes: ['trunk', 'motorway'], minzoom: 4, national: true, width: [4, 0.9, 7, 2, 10, 3.6, 14, 8, 18, 26] },
];

/** Ancho según la clase, igual al de `ROADS`, en una sola capa para todas. */
function widthByClass(zooms: readonly number[], change: (width: number) => number): ExpressionSpecification {
  const at = (w: number[], z: number) => {
    for (let i = w.length - 4; i >= 0; i -= 2) if (z >= w[i]! || i === 0) {
      const [a, va, b, vb] = w.slice(i, i + 4) as [number, number, number, number], t = (1.4 ** (Math.min(z, b) - a) - 1) / (1.4 ** (b - a) - 1);
      return va + (vb - va) * Math.max(0, t);
    }
    return w[1]!;
  };
  return ['interpolate', ['exponential', 1.4], ['zoom'], ...zooms.flatMap((z) => [z, ['match', ['get', 'class'], ...ROADS.flatMap((r) => [r.classes, change(at(r.width, z))]), 1]])] as unknown as ExpressionSpecification;
}

export function fleetStyle(base: StyleSpecification, id: DrawableStyle, threeD: boolean): StyleSpecification {
  const entry = Object.entries(base.sources).find(([, s]) => s.type === 'vector');
  if (!entry) throw new Error('El estilo configurado no tiene una fuente vectorial.');
  const [source, tiles] = entry;
  const p = PALETTE[id];
  const nav = id === 'navegacion', photo = id === 'satelital' ? satellite : null;
  const from = (layer: string) => ({ source, 'source-layer': layer });
  // Navegación muestra las huellas desde más lejos.
  const roads = ROADS.map((r) => (nav && r.id === 'huellas' ? { ...r, minzoom: 11 } : r));
  const thick = nav ? 1.25 : 1;
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const roadLayer = (r: (typeof ROADS)[number], edge: boolean): LayerSpecification => ({
    id: `alas-ruta-${r.id}${edge ? '-borde' : ''}`, type: 'line', ...from('transportation'), minzoom: r.minzoom, layout: round,
    filter: ['all', isLine, classIn(...r.classes)],
    paint: {
      'line-color': edge ? (r.national ? p.nationalEdge : p.roadEdge) : r.national ? p.national : p.road,
      // El borde sobresale 1 px a cada lado desde que la ruta tiene cuerpo; de lejos sería más borde que ruta.
      'line-width': byZoom(...r.width.map((v, i) => (i % 2 ? v * thick + (edge ? Math.min(2, v * 0.8) : 0) : v))),
      'line-opacity': fade(r.minzoom, r.minzoom + 0.8),
    },
  });
  const label = { 'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.4 };
  const onRoads = (only: ExpressionSpecification): FilterSpecification => ['all', isLine, classIn(...ROADS.flatMap((r) => r.classes)), only];
  /** Sobre las calles comunes. Los puentes van arriba de lo que cruzan. */
  const roadDetail: LayerSpecification[] = [
    { id: 'alas-ruta-tierra', type: 'line', ...from('transportation'), minzoom: 13, layout: { 'line-join': 'round' }, filter: onRoads(['==', ['get', 'surface'], 'unpaved']), paint: { 'line-color': p.dirt, 'line-width': widthByClass([13, 15, 18], (w) => w * thick), 'line-opacity': fade(13, 14) } },
    { id: 'alas-ruta-tierra-trama', type: 'line', ...from('transportation'), minzoom: 13, filter: onRoads(['==', ['get', 'surface'], 'unpaved']), paint: { 'line-color': p.nationalEdge, 'line-width': widthByClass([13, 15, 18], (w) => w * thick * 0.42), 'line-dasharray': [1.4, 1.8], 'line-opacity': fade(13, 14) } },
    { id: 'alas-puente-borde', type: 'line', ...from('transportation'), minzoom: 13, layout: { 'line-join': 'round' }, filter: onRoads(['==', ['get', 'brunnel'], 'bridge']), paint: { 'line-color': p.shore, 'line-width': widthByClass([13, 15, 18], (w) => w * thick + 4), 'line-opacity': fade(13, 14) } },
    { id: 'alas-puente', type: 'line', ...from('transportation'), minzoom: 13, layout: round, filter: onRoads(['==', ['get', 'brunnel'], 'bridge']), paint: { 'line-color': ['match', ['get', 'class'], ['trunk', 'motorway'], p.national, p.road], 'line-width': widthByClass([13, 15, 18], (w) => w * thick), 'line-opacity': fade(13, 14) } },
    { id: 'alas-carriles', type: 'line', ...from('transportation'), minzoom: 15.5, filter: ['all', isLine, classIn('trunk', 'motorway', 'primary')], paint: { 'line-color': p.roadEdge, 'line-width': byZoom(15.5, 0.8, 18, 1.8), 'line-dasharray': [6, 6], 'line-opacity': fade(15.5, 16.2) } },
  ];
  const place = (name: string, classes: string[], minzoom: number, maxzoom: number, size: number[], extra: { bold?: boolean; maxRank?: ExpressionSpecification; dot?: number } = {}): LayerSpecification => ({
    id: `alas-lugar-osm-${name}`, type: 'symbol', ...from('place'), minzoom, maxzoom,
    filter: ['all', classIn(...classes), ...(extra.maxRank ? [['<=', ['coalesce', ['get', 'rank'], 99], extra.maxRank] as ExpressionSpecification] : [])],
    layout: {
      'text-field': SPANISH_NAME, 'text-font': extra.bold ? BOLD : REGULAR, 'text-size': byZoom(...size), 'text-max-width': 8, 'text-padding': extra.dot ? 4 : 10,
      // De lejos, un punto marca el lugar exacto; de cerca el nombre va sobre la propia ciudad.
      ...(extra.dot ? {
        'icon-image': ['step', ['zoom'], CITY_DOT, 12, ''] as ExpressionSpecification, 'icon-size': extra.dot, 'icon-padding': 0,
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'] as ('top' | 'bottom' | 'right' | 'left')[], 'text-radial-offset': ['step', ['zoom'], 0.45, 12, 0] as ExpressionSpecification,
      } : {}),
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    },
    paint: { ...label, 'text-opacity': FADE_ABROAD, 'icon-opacity': FADE_ABROAD },
  });

  /** De noche: el resplandor de las ciudades y del alumbrado, debajo de las calles. */
  const glow = (name: string, classes: string[], minzoom: number, width: number[], opacity: number): LayerSpecification => ({
    id: `alas-luz-${name}`, type: 'line', ...from('transportation'), minzoom, layout: round, filter: ['all', isLine, classIn(...classes)],
    paint: { 'line-color': '#FFB765', 'line-width': byZoom(...width), 'line-blur': byZoom(...width.map((v, i) => (i % 2 ? v * 0.8 : v))), 'line-opacity': fade(minzoom, minzoom + 1, opacity) },
  });
  const lights: LayerSpecification[] = id !== 'oscuro' ? [] : [
    {
      id: 'alas-luz-ciudades', type: 'circle', ...from('place'), minzoom: 4, maxzoom: 14, filter: classIn('city', 'town'),
      paint: {
        'circle-color': '#FFC27D', 'circle-blur': 1, 'circle-pitch-alignment': 'map',
        'circle-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 4, ['match', ['get', 'class'], 'city', 9, 3], 8, ['match', ['get', 'class'], 'city', 46, 18], 13, ['match', ['get', 'class'], 'city', 340, 170]],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['within', PARAGUAY], 0.42, 0.14], 9, ['case', ['within', PARAGUAY], 0.26, 0.1], 13.5, 0],
      },
    },
    glow('rutas', ['trunk', 'motorway'], 5, [5, 3, 10, 12, 14, 34, 18, 90], 0.2),
    glow('avenidas', ['primary', 'secondary', 'tertiary'], 10, [10, 4, 14, 22, 18, 64], 0.13),
    glow('calles', ['minor'], 13, [13, 4, 15, 14, 18, 46], 0.08),
  ];

  const layers: LayerSpecification[] = [
    { id: 'fondo', type: 'background', paint: { 'background-color': p.land } },
    { id: 'alas-vegetacion', type: 'fill', ...from('landcover'), filter: classIn('wood', 'grass', 'wetland', 'farmland'), paint: { 'fill-color': p.green, 'fill-opacity': 0.55, 'fill-antialias': false } },
    { id: 'alas-parques', type: 'fill', ...from('park'), minzoom: 6, paint: { 'fill-color': p.green, 'fill-opacity': 0.6, 'fill-antialias': false } },
    { id: 'alas-urbano', type: 'fill', ...from('landuse'), filter: classIn('residential', 'commercial', 'industrial'), paint: { 'fill-color': p.urban, 'fill-antialias': false } },
    { id: 'alas-predios', type: 'fill', ...from('landuse'), minzoom: 12, filter: classIn('industrial', 'school', 'college', 'university', 'hospital', 'stadium', 'pitch', 'retail', 'bus_station', 'military', 'cemetery'), paint: { 'fill-color': p.campus, 'fill-opacity': fade(12, 13.5, 0.85) } },
    { id: 'alas-arbolado', type: 'fill', ...from('landcover'), minzoom: 13, filter: ['any', classIn('wood'), ['match', ['get', 'subclass'], ['park', 'garden'], true, false]], paint: { 'fill-pattern': TREES, 'fill-opacity': fade(13, 14.2) } },
    { id: 'alas-rios', type: 'line', ...from('waterway'), minzoom: 6, filter: classIn('river', 'canal'), layout: round, paint: { 'line-color': p.water, 'line-width': byZoom(6, 0.6, 12, 2, 18, 8) } },
    { id: 'alas-arroyos', type: 'line', ...from('waterway'), minzoom: nav ? 9 : 12, filter: classIn('stream', 'drain', 'ditch'), layout: round, paint: { 'line-color': p.water, 'line-width': byZoom(9, 0.5, 12, 1.2, 18, 7), 'line-opacity': fade(nav ? 9 : 12, nav ? 10 : 13) } },
    { id: 'alas-agua', type: 'fill', ...from('water'), paint: { 'fill-color': p.water } },
    { id: 'alas-costa', type: 'line', ...from('water'), minzoom: 11, paint: { 'line-color': p.shore, 'line-width': byZoom(11, 0.8, 14, 1.4, 18, 2.4), 'line-opacity': fade(11, 12) } },
    { id: 'alas-aeropuerto', type: 'fill', ...from('aeroway'), minzoom: 11, filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false], paint: { 'fill-color': p.campus } },
    { id: 'alas-pistas', type: 'line', ...from('aeroway'), minzoom: 11, filter: ['all', isLine, classIn('runway', 'taxiway')], paint: { 'line-color': p.road, 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 10, ['match', ['get', 'class'], 'runway', 1.6, 0.5], 14, ['match', ['get', 'class'], 'runway', 9, 3], 18, ['match', ['get', 'class'], 'runway', 60, 20]] } },
    // Sombra corrida, todos hacia el mismo lado: despega el edificio del piso sin costo.
    { id: 'alas-edificios-sombra', type: 'fill', ...from('building'), minzoom: 14.5, paint: { 'fill-color': p.shadow, 'fill-opacity': fade(14.5, 15.5, id === 'oscuro' ? 0.4 : 0.16), 'fill-antialias': false, 'fill-translate-anchor': 'map', 'fill-translate': DROP } },
    { id: 'alas-casas-sombra', type: 'fill', source: DETAIL, 'source-layer': 'casas', minzoom: 14.5, paint: { 'fill-color': p.shadow, 'fill-opacity': fade(14.5, 15.5, id === 'oscuro' ? 0.4 : 0.16), 'fill-antialias': false, 'fill-translate-anchor': 'map', 'fill-translate': DROP } },
    { id: 'alas-casas', type: 'fill', source: DETAIL, 'source-layer': 'casas', minzoom: 14, paint: { 'fill-color': p.building, 'fill-opacity': fade(14, 14.6) } },
    { id: 'alas-edificios', type: 'fill', ...from('building'), minzoom: 13, paint: { 'fill-color': p.building, 'fill-opacity': fade(13, 14) } },
    ...lights,
    ...roads.map((r) => roadLayer(r, true)),
    ...roads.map((r) => roadLayer(r, false)),
    ...roadDetail,
    { id: 'alas-departamentos', type: 'line', ...from('boundary'), minzoom: 5, filter: borderLevel(4), layout: { 'line-join': 'round' }, paint: { 'line-color': p.border, 'line-width': byZoom(5, 0.7, 12, 1.6), 'line-opacity': p.departmentOpacity } },
    // Natural Earth no calza con OSM de cerca: el velo se va antes de que se note.
    { id: 'alas-exterior', type: 'fill', source: 'alas-exterior', paint: { 'fill-color': p.veil, 'fill-antialias': false, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.72, 11, 0] } },
    { id: 'alas-frontera', type: 'line', ...from('boundary'), filter: ['all', borderLevel(2) as ExpressionSpecification, ['any', ['==', ['get', 'adm0_l'], 'PRY'], ['==', ['get', 'adm0_r'], 'PRY']]], layout: round, paint: { 'line-color': p.border, 'line-width': byZoom(3, 1, 8, 1.8, 12, 2.6), 'line-opacity': p.borderOpacity } },
    {
      id: BUILDINGS_3D, type: 'fill-extrusion', ...from('building'), minzoom: 14, filter: ['!', ['has', 'hide_3d']],
      layout: { visibility: threeD ? 'visible' : 'none' },
      paint: {
        // Los más altos, un tono más fuerte. Crecen desde el piso al acercarse.
        'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 0], 4, p.building, 18, p.building3d, 60, p.tall], 'fill-extrusion-opacity': 0.92,
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, ['coalesce', ['get', 'render_height'], 0]], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      },
    },
    {
      id: HOUSES_3D, type: 'fill-extrusion', source: DETAIL, 'source-layer': 'casas', minzoom: 14,
      layout: { visibility: threeD ? 'visible' : 'none' },
      paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'alto'], 0], 4, p.building, 18, p.building3d, 60, p.tall], 'fill-extrusion-opacity': 0.92,
        // Sin altura conocida, la misma que el mapa base le da a una casa.
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, ['coalesce', ['get', 'alto'], 5]],
      },
    },
    {
      id: 'alas-sentido', type: 'symbol', ...from('transportation'), minzoom: 15.5, filter: ['all', isLine, ['match', ['get', 'oneway'], [1, -1], true, false], classIn('trunk', 'motorway', 'primary', 'secondary', 'tertiary', 'minor')],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 170, 'icon-image': ONE_WAY, 'icon-size': byZoom(15.5, 0.6, 18, 1), 'icon-rotate': ['case', ['==', ['get', 'oneway'], -1], 180, 0], 'icon-padding': 1 },
      paint: { 'icon-opacity': fade(15.5, 16) },
    },
    {
      id: 'alas-numero', type: 'symbol', ...from('housenumber'), minzoom: 16.5,
      layout: { 'text-field': ['get', 'housenumber'], 'text-font': REGULAR, 'text-size': 10, 'text-padding': 6 },
      paint: { ...label, 'text-color': p.soft, 'text-halo-width': 1 },
    },
    {
      id: REFERENCES, type: 'symbol', ...from('poi'), minzoom: 14.5,
      // De a poco: primero las más importantes de cada cuadra.
      filter: ['all', ['has', 'name'], classIn(...Object.values(PLACE_CLASSES).flat()), ['<=', ['coalesce', ['get', 'rank'], 999], ['step', ['zoom'], 6, 15, 14, 16, 40, 17, 9999]]],
      layout: {
        'icon-image': PLACE_IMAGE,
        'icon-size': byZoom(14.5, 0.72, 18, 1), 'icon-padding': 6, 'text-field': ['step', ['zoom'], '', 15.5, SPANISH_NAME], 'text-font': REGULAR, 'text-size': 10.5, 'text-max-width': 8,
        'text-anchor': 'top', 'text-offset': [0, 0.95], 'text-optional': true, 'symbol-sort-key': ['-', ['coalesce', ['get', 'rank'], 999], ['match', ['get', 'class'], ['fuel', 'border_control', 'hospital'], 500, 0]],
      },
      paint: { ...label, 'text-color': p.soft, 'icon-opacity': fade(14.5, 15), 'text-opacity': fade(15.5, 16) },
    },
    {
      id: SHOPS, type: 'symbol', source: DETAIL, 'source-layer': 'negocios', minzoom: 15,
      filter: ['<=', ['get', 'rank'], ['step', ['zoom'], 40, 15.8, 120, 16.5, 9999]],
      layout: {
        'icon-image': PLACE_IMAGE, 'icon-size': byZoom(14.5, 0.72, 18, 1), 'icon-padding': 8, 'text-field': ['step', ['zoom'], '', 16, ['get', 'name']], 'text-font': REGULAR, 'text-size': 10.5, 'text-max-width': 8,
        'text-anchor': 'top', 'text-offset': [0, 0.95], 'text-optional': true, 'symbol-sort-key': ['get', 'rank'],
      },
      paint: { ...label, 'text-color': p.soft, 'icon-opacity': fade(15, 15.4), 'text-opacity': fade(16, 16.4) },
    },
    {
      id: 'alas-rio-nombre', type: 'symbol', ...from('waterway'), minzoom: 11.5, filter: ['all', isLine, ['has', 'name']],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': SPANISH_NAME, 'text-font': REGULAR, 'text-size': byZoom(11, 10, 16, 12.5), 'text-letter-spacing': 0.06 },
      paint: { ...label, 'text-color': p.waterText },
    },
    {
      id: 'alas-agua-nombre', type: 'symbol', ...from('water_name'), minzoom: 11,
      // En OSM hay piletas y desagües con nombre: no orientan a nadie.
      filter: ['all', ['has', 'name'], ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false], ...['iscina', 'ileta', 'umidero', 'esagüe'].map((word): ExpressionSpecification => ['!', ['in', word, ['get', 'name']]])],
      layout: { 'text-field': SPANISH_NAME, 'text-font': REGULAR, 'text-size': byZoom(11, 10.5, 15, 13), 'text-max-width': 7, 'text-letter-spacing': 0.06 },
      paint: { ...label, 'text-color': p.waterText },
    },
    {
      // Los lagos grandes traen una línea por el medio para acostar el nombre.
      id: 'alas-lago-nombre', type: 'symbol', ...from('water_name'), minzoom: 8, filter: ['all', ['has', 'name'], isLine],
      layout: { 'symbol-placement': 'line-center', 'text-field': SPANISH_NAME, 'text-font': REGULAR, 'text-size': byZoom(8, 10.5, 14, 15), 'text-letter-spacing': 0.1, 'text-max-angle': 60 },
      paint: { ...label, 'text-color': p.waterText },
    },
    {
      id: 'alas-aeropuerto-nombre', type: 'symbol', ...from('aerodrome_label'), minzoom: 11, filter: ['has', 'name'],
      layout: { 'icon-image': placeIcon('AVION'), 'text-field': SPANISH_NAME, 'text-font': REGULAR, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 1], 'text-max-width': 9, 'text-optional': true },
      paint: { ...label, 'text-color': p.soft },
    },
    {
      id: 'alas-calle-nombre', type: 'symbol', ...from('transportation_name'), minzoom: nav ? 12.5 : 14,
      // Las bicisendas no son para camiones. Las calles chicas, recién de cerca.
      filter: ['all', isLine, ['!=', ['get', 'class'], 'path'], ['any', ['>=', ['zoom'], nav ? 12 : 15], classIn('trunk', 'motorway', 'primary', 'secondary', 'tertiary')]],
      layout: {
        'symbol-placement': 'line', 'symbol-spacing': 340, 'text-field': SPANISH_NAME, 'text-font': REGULAR,
        'text-size': ['interpolate', ['linear'], ['zoom'], 14, ['match', ['get', 'class'], ['trunk', 'motorway', 'primary', 'secondary'], 11, 9.5], 18, ['match', ['get', 'class'], ['trunk', 'motorway', 'primary', 'secondary'], 15, 13]],
      },
      paint: label,
    },
    {
      id: 'alas-ruta-numero', type: 'symbol', ...from('transportation_name'), minzoom: 6, filter: ['all', ['has', 'ref'], classIn('trunk', 'motorway')],
      layout: {
        'symbol-placement': 'line', 'symbol-spacing': nav ? 240 : 420, 'text-field': ROAD_REF, 'text-font': BOLD, 'text-size': nav ? 12 : 10, 'text-padding': 12,
        'icon-image': ROAD_SHIELD, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 3, 1, 3], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport',
        'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport',
      },
      paint: { 'text-color': p.ref, 'text-opacity': FADE_ABROAD, 'icon-opacity': FADE_ABROAD },
    },
    place('barrio', ['suburb', 'neighbourhood'], nav ? 12.5 : 13, 17, [13, 10, 16, 12]),
    place('pueblo', ['village'], 9, 16, [9, 10, 15, 13], { dot: 0.75 }),
    place('distrito', ['town'], 6, 16, [6, 10.5, 9, 12, 14, 15], { dot: 0.9 }),
    place('ciudad', ['city'], 4, 15, [4, 11.5, 8, 14.5, 14, 19], { bold: true, dot: 1.15 }),
  ];

  return {
    version: 8,
    ...(base.glyphs ? { glyphs: base.glyphs } : {}),
    light: { anchor: 'viewport', color: '#ffffff', intensity: 0.25 },
    sources: {
      [source]: tiles,
      [DETAIL]: { type: 'vector', tiles: [`${SERVER || (globalThis.location?.origin ?? '')}/v1/mapa/detalle/{z}/{x}/{y}`], minzoom: 14, maxzoom: 14, bounds: [-62.65, -27.61, -54.24, -19.28], attribution: '<a href="https://docs.overturemaps.org/attribution" target="_blank" rel="noreferrer">© Overture</a>' },
      ...(photo ? { 'alas-satelite': { type: 'raster' as const, tiles: [photo.tiles], tileSize: 256, maxzoom: photo.maxzoom, attribution: photo.attribution } } : {}),
      'alas-exterior': {
        type: 'geojson',
        data: { type: 'Feature', properties: null, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], PARAGUAY_RING] } },
      },
    },
    layers: photo ? [layers[0]!, { id: 'alas-foto', type: 'raster', source: 'alas-satelite', paint: { 'raster-saturation': -0.12, 'raster-contrast': 0.04, 'raster-fade-duration': 260 } }, ...layers.slice(1).filter((l) => !IN_PHOTO.test(l.id)).map(over)] : layers,
  };
}
/** Las rutas sobre la foto se afinan al acercarse: ahí ya se ven. */
function over(l: LayerSpecification): LayerSpecification {
  if (l.id === 'alas-exterior') return { ...l, paint: { 'fill-color': '#0B1727', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.35, 11, 0] } } as LayerSpecification;
  return l.type === 'line' && l.id.startsWith('alas-ruta-') ? { ...l, paint: { ...l.paint, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, l.id.endsWith('-borde') ? 0.35 : 0.8, 12, l.id.endsWith('-borde') ? 0.25 : 0.6, 15, 0.12, 16.5, 0] } } as LayerSpecification : l;
}

/** Fondo liso, con el contorno del país, para seguir mostrando los camiones cuando el mapa base no carga. Sin `glyphs`, el texto usa fuentes locales. */
export function plainStyle(id: DrawableStyle): StyleSpecification {
  const p = PALETTE[id];
  return {
    version: 8,
    sources: { 'alas-exterior': { type: 'geojson', data: { type: 'Feature', properties: null, geometry: PARAGUAY } } },
    layers: [
      { id: 'fondo', type: 'background', paint: { 'background-color': p.veil } },
      { id: 'alas-pais', type: 'fill', source: 'alas-exterior', paint: { 'fill-color': p.land, 'fill-outline-color': p.border } },
    ],
  };
}
