/// <reference types="vite/client" />
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { PARAGUAY_RING } from './paraguay.ts';
import { CITY_DOT, ROAD_SHIELD } from './pois.ts';
import type { MapStyleId, MapStyleOption } from './types.ts';

export type DrawableStyle = Exclude<MapStyleId, 'satelital'>;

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
  { id: 'satelital', label: 'Satelital', available: false, reason: 'Sin proveedor de imágenes satelitales.' },
];

/** Estilo que se puede dibujar y, si no es el pedido, por qué. */
export function resolveStyle(id: MapStyleId): { id: DrawableStyle; notice: string | null } {
  if (id !== 'satelital') return { id, notice: null };
  return { id: 'estandar', notice: MAP_STYLES.find((o) => o.id === id)?.reason ?? null };
}

export const BUILDINGS_3D = 'alas-edificios-3d';
/** Nombre de lugar con menos prioridad: lo que se ponga debajo cede ante todos los nombres. */
export const FIRST_PLACE_LABEL = 'alas-lugar-osm-barrio';

interface Palette {
  land: string; urban: string; green: string; water: string; road: string; roadEdge: string; national: string; nationalEdge: string;
  building: string; building3d: string; border: string; borderOpacity: number; departmentOpacity: number;
  text: string; halo: string; ref: string; /** Velo sobre lo que queda fuera de Paraguay. */ veil: string;
}

/** Maqueta monocroma: todo en la gama lavanda, y el color queda para los camiones. */
const LIGHT: Palette = {
  land: '#DCE3F4', urban: '#E3E9F7', green: '#D7E1EF', water: '#C6D2EC', road: '#FFFFFF', roadEdge: '#C3CEE6', national: '#FFFFFF', nationalEdge: '#A9B9DB',
  building: '#BDD3F4', building3d: '#A9CAF7', border: '#0D5B83', borderOpacity: 0.55, departmentOpacity: 0.22,
  text: '#34495E', halo: '#EDF1FA', ref: '#0D5B83', veil: '#E6EBF4',
};
const NIGHT: Palette = {
  land: '#15263F', urban: '#21395C', green: '#173240', water: '#1C4A70', road: '#5A7499', roadEdge: '#0C192C', national: '#9DB0CC', nationalEdge: '#0C192C',
  building: '#2D4C76', building3d: '#3A659F', border: '#8C9DBA', borderOpacity: 0.7, departmentOpacity: 0.36,
  text: '#E6EEF8', halo: '#0D1A2D', ref: '#D4E8F1', veil: '#0F1C30',
};
/** Misma base, con las rutas en color para seguirlas de un vistazo. */
const NAVIGATION: Palette = { ...LIGHT, roadEdge: '#AFBEDD', national: '#FFC46B', nationalEdge: '#B7791F' };
const PALETTE: Record<DrawableStyle, Palette> = { estandar: LIGHT, oscuro: NIGHT, navegacion: NAVIGATION };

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
const isLine: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const classIn = (...names: string[]): ExpressionSpecification => ['match', ['get', 'class'], names, true, false];
const borderLevel = (level: number): FilterSpecification => ['all', ['==', ['get', 'admin_level'], level], ['!=', ['get', 'maritime'], 1]];

/**
 * En Paraguay OSM las rutas nacionales son `trunk` o `motorway`, con ref "PY01", "PY02"…, y los departamentos son
 * `admin_level` 4 (comprobado en las teselas de OpenFreeMap del 20/12/2026). Anchos en píxeles por zoom.
 */
const ROADS: { id: string; classes: string[]; minzoom: number; national?: true; width: number[]; navOnly?: true }[] = [
  { id: 'huellas', classes: ['track'], minzoom: 11, width: [11, 0.5, 15, 1.6, 18, 5], navOnly: true },
  { id: 'servicio', classes: ['service'], minzoom: 14, width: [14, 0.8, 18, 7] },
  { id: 'calles', classes: ['minor'], minzoom: 12, width: [12, 0.6, 15, 4, 18, 14] },
  { id: 'terciarias', classes: ['tertiary'], minzoom: 9, width: [9, 0.6, 13, 3, 18, 17] },
  { id: 'secundarias', classes: ['primary', 'secondary'], minzoom: 6, width: [6, 0.6, 10, 2, 14, 5.5, 18, 21] },
  { id: 'nacionales', classes: ['trunk', 'motorway'], minzoom: 4, national: true, width: [4, 0.9, 7, 2, 10, 3.6, 14, 8, 18, 26] },
];

export function fleetStyle(base: StyleSpecification, id: DrawableStyle, threeD: boolean): StyleSpecification {
  const entry = Object.entries(base.sources).find(([, s]) => s.type === 'vector');
  if (!entry) throw new Error('El estilo configurado no tiene una fuente vectorial.');
  const [source, tiles] = entry;
  const p = PALETTE[id];
  const nav = id === 'navegacion';
  const from = (layer: string) => ({ source, 'source-layer': layer });
  const roads = ROADS.filter((r) => nav || !r.navOnly);
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const roadLayer = (r: (typeof ROADS)[number], edge: boolean): LayerSpecification => ({
    id: `alas-ruta-${r.id}${edge ? '-borde' : ''}`, type: 'line', ...from('transportation'), minzoom: r.minzoom, layout: round,
    filter: ['all', isLine, classIn(...r.classes)],
    paint: {
      'line-color': edge ? (r.national ? p.nationalEdge : p.roadEdge) : r.national ? p.national : p.road,
      // El borde sobresale 1 px a cada lado desde que la ruta tiene cuerpo; de lejos sería más borde que ruta.
      'line-width': byZoom(...r.width.map((v, i) => (i % 2 ? v * (nav ? 1.25 : 1) + (edge ? Math.min(2, v * 0.8) : 0) : v))),
      'line-opacity': fade(r.minzoom, r.minzoom + 0.8),
    },
  });
  const label = { 'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.4 };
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
    { id: 'alas-rios', type: 'line', ...from('waterway'), minzoom: 6, filter: classIn('river', 'canal', ...(nav ? ['stream'] : [])), layout: round, paint: { 'line-color': p.water, 'line-width': byZoom(6, 0.6, 12, 2, 18, 8) } },
    { id: 'alas-agua', type: 'fill', ...from('water'), paint: { 'fill-color': p.water } },
    { id: 'alas-edificios', type: 'fill', ...from('building'), minzoom: 13, paint: { 'fill-color': p.building, 'fill-opacity': fade(13, 14) } },
    ...lights,
    ...roads.map((r) => roadLayer(r, true)),
    ...roads.map((r) => roadLayer(r, false)),
    { id: 'alas-departamentos', type: 'line', ...from('boundary'), minzoom: 5, filter: borderLevel(4), layout: { 'line-join': 'round' }, paint: { 'line-color': p.border, 'line-width': byZoom(5, 0.7, 12, 1.6), 'line-opacity': p.departmentOpacity } },
    // Natural Earth no calza con OSM de cerca: el velo se va antes de que se note.
    { id: 'alas-exterior', type: 'fill', source: 'alas-exterior', paint: { 'fill-color': p.veil, 'fill-antialias': false, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.72, 11, 0] } },
    { id: 'alas-frontera', type: 'line', ...from('boundary'), filter: ['all', borderLevel(2) as ExpressionSpecification, ['any', ['==', ['get', 'adm0_l'], 'PRY'], ['==', ['get', 'adm0_r'], 'PRY']]], layout: round, paint: { 'line-color': p.border, 'line-width': byZoom(3, 1, 8, 1.8, 12, 2.6), 'line-opacity': p.borderOpacity } },
    {
      id: BUILDINGS_3D, type: 'fill-extrusion', ...from('building'), minzoom: 14, filter: ['!', ['has', 'hide_3d']],
      layout: { visibility: threeD ? 'visible' : 'none' },
      paint: {
        'fill-extrusion-color': p.building3d, 'fill-extrusion-opacity': 0.9,
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 0], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      },
    },
    {
      id: 'alas-calle-nombre', type: 'symbol', ...from('transportation_name'), minzoom: nav ? 12.5 : 15, filter: isLine,
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': SPANISH_NAME, 'text-font': REGULAR, 'text-size': 11 },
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
      'alas-exterior': {
        type: 'geojson',
        data: { type: 'Feature', properties: null, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], PARAGUAY_RING] } },
      },
    },
    layers,
  };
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
