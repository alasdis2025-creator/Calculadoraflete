import type { LayerSpecification, SourceSpecification, StyleSpecification } from '@maplibre/maplibre-react-native';
/** La librería no publica el tipo de sus expresiones. */
type ExpressionSpecification = any;

/** El mapa lavanda de la web, con menos capas: lo que un conductor necesita ver, liviano para el teléfono. */
interface Palette { land: string; urban: string; green: string; water: string; road: string; edge: string; main: string; mainEdge: string; low: string; high: string; border: string; text: string; soft: string; halo: string; ref: string; waterText: string }
const DAY: Palette = { land: '#DCE3F4', urban: '#E3E9F7', green: '#D7E1EF', water: '#C6D2EC', road: '#FFFFFF', edge: '#C3CEE6', main: '#FFFFFF', mainEdge: '#A9B9DB', low: '#BDD3F4', high: '#A9CAF7', border: '#0D5B83', text: '#34495E', soft: '#5E7191', halo: '#EDF1FA', ref: '#0D5B83', waterText: '#5877AE' };
const NIGHT: Palette = { land: '#15263F', urban: '#21395C', green: '#173240', water: '#1C4A70', road: '#5A7499', edge: '#0C192C', main: '#9DB0CC', mainEdge: '#0C192C', low: '#2D4C76', high: '#3A659F', border: '#8C9DBA', text: '#E6EEF8', soft: '#A6B9D2', halo: '#0D1A2D', ref: '#D4E8F1', waterText: '#8FBFE3' };

export const TILES: SourceSpecification = { type: 'vector', url: 'https://tiles.openfreemap.org/planet' };
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name']], PLAIN = ['Noto Sans Regular'], BOLD = ['Noto Sans Bold'];
const zoom = (...s: number[]) => ['interpolate', ['exponential', 1.4], ['zoom'], ...s] as unknown as ExpressionSpecification;
const fade = (a: number, b: number, o = 1): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], a, 0, b, o];
const kind = (...k: string[]): ExpressionSpecification => ['match', ['get', 'class'], k, true, false];
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
const ROADS: [id: string, classes: string[], from: number, width: number[]][] = [
  ['servicio', ['service', 'track'], 14, [14, 0.8, 18, 7]], ['calles', ['minor'], 12, [12, 0.6, 15, 4, 18, 15]], ['terciarias', ['tertiary'], 9, [9, 0.6, 13, 3, 18, 18]],
  ['avenidas', ['primary', 'secondary'], 6, [6, 0.6, 10, 2, 14, 5.5, 18, 22]], ['rutas', ['trunk', 'motorway'], 4, [4, 0.9, 7, 2, 10, 3.6, 14, 8, 18, 27]],
];

/** `tiles` y `glyphs`: los de una zona descargada, para verla sin internet. */
export function lavender(night: boolean, tiles: SourceSpecification = TILES, glyphs: string = GLYPHS): StyleSpecification {
  const p = night ? NIGHT : DAY, from = (layer: string) => ({ source: 'calles', 'source-layer': layer }), label = { 'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.4 };
  const road = ([id, classes, min, width]: (typeof ROADS)[number], edge: boolean): LayerSpecification => ({
    id: `via-${id}${edge ? '-borde' : ''}`, type: 'line', ...from('transportation'), minzoom: min, filter: kind(...classes), layout: ROUND,
    paint: { 'line-color': id === 'rutas' ? (edge ? p.mainEdge : p.main) : edge ? p.edge : p.road, 'line-width': zoom(...width.map((v, i) => (i % 2 ? v + (edge ? Math.min(2, v * 0.8) : 0) : v))), 'line-opacity': fade(min, min + 0.8) },
  });
  const place = (id: string, classes: string[], min: number, max: number, size: number[], bold = false): LayerSpecification => ({
    id: `lugar-${id}`, type: 'symbol', ...from('place'), minzoom: min, maxzoom: max, filter: kind(...classes),
    layout: { 'text-field': NAME, 'text-font': bold ? BOLD : PLAIN, 'text-size': zoom(...size), 'text-max-width': 8, 'text-padding': 10, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] }, paint: label,
  });
  return {
    version: 8, glyphs, light: { anchor: 'viewport', color: '#ffffff', intensity: 0.25 }, sources: { calles: tiles },
    layers: [
      { id: 'fondo', type: 'background', paint: { 'background-color': p.land } },
      { id: 'verde', type: 'fill', ...from('landcover'), filter: kind('wood', 'grass', 'wetland', 'farmland'), paint: { 'fill-color': p.green, 'fill-opacity': 0.55, 'fill-antialias': false } },
      { id: 'urbano', type: 'fill', ...from('landuse'), filter: kind('residential', 'commercial', 'industrial'), paint: { 'fill-color': p.urban, 'fill-antialias': false } },
      { id: 'rio', type: 'line', ...from('waterway'), minzoom: 8, layout: ROUND, paint: { 'line-color': p.water, 'line-width': zoom(8, 0.6, 12, 1.6, 18, 8) } },
      { id: 'agua', type: 'fill', ...from('water'), paint: { 'fill-color': p.water } },
      { id: 'casas', type: 'fill', ...from('building'), minzoom: 13, maxzoom: 15, paint: { 'fill-color': p.low, 'fill-opacity': fade(13, 14) } },
      ...ROADS.map((r) => road(r, true)), ...ROADS.map((r) => road(r, false)),
      { id: 'departamentos', type: 'line', ...from('boundary'), minzoom: 5, filter: ['==', ['get', 'admin_level'], 4], paint: { 'line-color': p.border, 'line-width': zoom(5, 0.7, 12, 1.6), 'line-opacity': 0.22 } },
      { id: 'frontera', type: 'line', ...from('boundary'), filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], layout: ROUND, paint: { 'line-color': p.border, 'line-width': zoom(3, 1, 8, 1.8, 12, 2.6), 'line-opacity': 0.5 } },
      {
        id: 'edificios', type: 'fill-extrusion', ...from('building'), minzoom: 14.5,
        paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 0], 4, p.low, 18, p.high], 'fill-extrusion-opacity': 0.9, 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, ['coalesce', ['get', 'render_height'], 4]] },
      },
      {
        id: 'via-nombre', type: 'symbol', ...from('transportation_name'), minzoom: 13.5, filter: ['!=', ['get', 'class'], 'path'],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 340, 'text-field': NAME, 'text-font': PLAIN, 'text-size': zoom(14, 10.5, 18, 15) }, paint: label,
      },
      {
        id: 'ruta-numero', type: 'symbol', ...from('transportation_name'), minzoom: 7, maxzoom: 15, filter: ['all', ['has', 'ref'], kind('trunk', 'motorway')],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 380, 'text-field': ['get', 'ref'], 'text-font': BOLD, 'text-size': 11, 'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport', 'text-padding': 12 },
        paint: { 'text-color': p.ref, 'text-halo-color': p.halo, 'text-halo-width': 2.2 },
      },
      { id: 'agua-nombre', type: 'symbol', ...from('water_name'), minzoom: 9, layout: { 'text-field': NAME, 'text-font': PLAIN, 'text-size': 12, 'text-max-width': 7 }, paint: { ...label, 'text-color': p.waterText } },
      place('barrio', ['suburb', 'neighbourhood'], 13, 17, [13, 11, 16, 13]), place('pueblo', ['village'], 9, 16, [9, 11, 15, 14]), place('distrito', ['town'], 6, 16, [6, 11, 9, 13, 14, 16]), place('ciudad', ['city'], 4, 15, [4, 12, 8, 15, 14, 20], true),
    ],
  };
}
