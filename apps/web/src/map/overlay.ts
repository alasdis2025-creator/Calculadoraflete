import type { ExpressionSpecification, FilterSpecification, GeoJSONSourceSpecification, LayerSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { collection } from './features.ts';

export const SOURCE = {
  trucks: 'alas-camiones', selected: 'alas-elegido', accuracy: 'alas-precision', places: 'alas-lugares', stops: 'alas-paradas',
  track: 'alas-recorrido', progress: 'alas-avance', ends: 'alas-extremos', playback: 'alas-reproduccion', trails: 'alas-estelas', pois: 'alas-puntos', guide: 'alas-trayecto',
} as const;
export type SourceId = (typeof SOURCE)[keyof typeof SOURCE];

export const LAYER = {
  cluster: 'alas-grupo', truck: 'alas-camion', selected: 'alas-elegido-camion', stop: 'alas-parada', track: 'alas-recorrido-linea', playback: 'alas-reproduccion-punto',
  guide: 'alas-trayecto-linea', guideCase: 'alas-trayecto-borde', trailOld: 'alas-estela-vieja', trail: 'alas-estela', trailSelected: 'alas-estela-elegida', trailEdge: 'alas-estela-borde', trailGlow: 'alas-estela-brillo', trailCase: 'alas-estela-elegida-borde', trackCase: 'alas-recorrido-borde', poi: 'alas-punto', home: 'alas-casa',
} as const;

const empty = collection<never, never>([]);

export function overlaySources(): Record<SourceId, GeoJSONSourceSpecification> {
  const plain = (): GeoJSONSourceSpecification => ({ type: 'geojson', data: empty });
  return {
    [SOURCE.places]: plain(), [SOURCE.track]: plain(), [SOURCE.progress]: plain(), [SOURCE.ends]: plain(), [SOURCE.stops]: plain(),
    [SOURCE.accuracy]: plain(), [SOURCE.playback]: plain(), [SOURCE.selected]: plain(),
    [SOURCE.trucks]: plain(),
    [SOURCE.trails]: plain(), [SOURCE.pois]: plain(), [SOURCE.guide]: { ...plain(), lineMetrics: true },
  };
}

const GAP_COLOR = '#6b7280';
const FONT = ['Noto Sans Bold'];
const isPoint: FilterSpecification = ['==', ['geometry-type'], 'Point'];
const isPlace: FilterSpecification = ['all', ['==', ['geometry-type'], 'Point'], ['!', ['get', 'home']]];
const isPolygon: FilterSpecification = ['==', ['geometry-type'], 'Polygon'];
const part = (p: 'RECORRIDO' | 'HUECO'): FilterSpecification => ['==', ['get', 'part'], p];

/** Las mismas tres capas para los camiones agrupables y para el elegido, que nunca queda escondido en un grupo. */
function truckLayers(source: SourceId, bodyId: string, scale: number, filter?: FilterSpecification): LayerSpecification[] {
  const f = filter ? { filter } : {};
  const label: SymbolLayerSpecification['layout'] = {
    'text-field': ['get', 'plate'], 'text-font': FONT, 'text-size': 11 * scale, 'text-anchor': 'top', 'text-offset': [0, 1.1],
    'text-optional': true, 'icon-allow-overlap': true, 'icon-ignore-placement': true,
  };
  return [
    {
      id: bodyId, type: 'circle', source, ...f,
      paint: {
        'circle-color': ['get', 'color'], 'circle-radius': 9.5 * scale, 'circle-pitch-alignment': 'viewport',
        // Aro rojo = falta señal GPS. Se ve aunque además falte internet (relleno gris).
        'circle-stroke-color': ['case', ['get', 'sinGps'], '#dc2626', '#ffffff'], 'circle-stroke-width': ['case', ['get', 'sinGps'], 3, 2],
      },
    },
    {
      id: `${bodyId}-icono`, type: 'symbol', source, ...f,
      layout: {
        ...label, 'icon-image': ['get', 'icon'], 'icon-size': 0.8 * scale,
        // El rumbo es geográfico: gira con el mapa.
        'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport',
        'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport',
      },
      paint: { 'text-color': '#34495E', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
    },
  ];
}

type LabelPaint = { 'text-color': string; 'text-halo-color': string; 'text-halo-width': number };

/** Capas que cambian según haya modelos 3D o no. */
export const ONLY_ICONS: string[] = [LAYER.truck, `${LAYER.truck}-icono`, LAYER.selected, `${LAYER.selected}-icono`, 'alas-elegido-aro', LAYER.playback];
export const ONLY_MODELS: string[] = [`${LAYER.truck}-chapa`, `${LAYER.selected}-chapa`];

/** Chapa debajo del modelo y marca de estado, para que no dependa solo del color de la base. */
function modelLabel(source: SourceId, id: string, text: LabelPaint, filter?: FilterSpecification): LayerSpecification {
  return {
    id: `${id}-chapa`, type: 'symbol', source, ...(filter ? { filter } : {}),
    layout: {
      visibility: 'none', 'text-field': ['get', 'plate'], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-optional': true,
      'text-offset': ['interpolate', ['linear'], ['zoom'], 16.5, ['literal', [0, 2.7]], 18, ['literal', [0, 3.6]], 20, ['literal', [0, 11]]],
      'icon-image': ['get', 'badge'], 'icon-offset': [24, -24], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
    paint: text,
  };
}

/** Recorrido en vivo. La cola que dibuja la capa 3D usa el mismo color. Con un camión elegido, los demás se apagan. */
export const TRAIL = { color: '#17729E', night: '#3A8DB5', width: 3.5, selected: '#0D5B83', selectedNight: '#45B0EC', selectedWidth: 6, opacity: 0.95, oldOpacity: 0.5, dimmed: 0.28 } as const;

/** El trayecto dibujado hasta `k` (0 a 1), de más intenso en el camión a más claro en el destino. */
export function guideColor(k: number, night: boolean, edge = false): ExpressionSpecification {
  const [a, b] = edge ? (night ? ['11,24,48', '11,24,48'] : ['255,255,255', '255,255,255']) : night ? ['88,178,232', '142,206,240'] : ['58,143,196', '118,184,224'], at = (t: number, alpha: number) => { const [p, q] = [a!, b!].map((s) => s.split(',').map(Number)); return `rgba(${p!.map((v, i) => Math.round(v + (q![i]! - v) * t)).join(',')},${alpha})`; };
  if (k >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, at(0, 1), 1, at(1, 1)];
  const tip = Math.min(0.998, Math.max(0.0002, k)), end = Math.min(0.9995, tip * 1.15 + 0.004);
  return ['interpolate', ['linear'], ['line-progress'], 0, at(0, k > 0 ? 1 : 0), tip, at(tip, k > 0 ? 1 : 0), end, at(end, 0), 1, at(1, 0)];
}

/** Las líneas engordan al acercarse, como una calle. La cola 3D pide el mismo grosor con `lineWidthAt`. */
const GROW: readonly [zoom: number, k: number][] = [[5, 0.5], [8, 0.72], [11, 1], [14, 1.4], [17, 2.1], [19, 2.8]];
export function lineWidthAt(base: number, zoom: number): number {
  const i = GROW.findIndex(([z]) => zoom < z);
  if (i === 0) return base * GROW[0]![1];
  if (i < 0) return base * GROW.at(-1)![1];
  const [[z0, a], [z1, b]] = [GROW[i - 1]!, GROW[i]!];
  return base * (a + ((b - a) * (zoom - z0)) / (z1 - z0));
}
const lineWidth = (base: number, extra = 0): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...GROW.flatMap(([z, k]) => [z, base * k + extra * Math.min(1, k)])] as unknown as ExpressionSpecification;

export const glowOpacity = (night: boolean) => (night ? 0.5 : 0.28);

export function overlayLayers(night = false): LayerSpecification[] {
  const text = (day: string): LabelPaint => (night ? { 'text-color': '#D6E4F2', 'text-halo-color': '#0B1830', 'text-halo-width': 1.8 } : { 'text-color': day, 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 });
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  return [
    {
      id: LAYER.poi, type: 'symbol', source: SOURCE.pois, minzoom: 8,
      layout: {
        'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.62, 12, 0.85, 16, 1.05], 'icon-padding': ['interpolate', ['linear'], ['zoom'], 8, ['literal', [10]], 13, ['literal', [3]]],
        'text-field': ['step', ['zoom'], '', 13.5, ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 1.1], 'text-max-width': 9, 'text-optional': true,
      },
      paint: { ...text('#34495E'), 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 8.6, 1] },
    },
    { id: 'alas-lugar-radio', type: 'fill', source: SOURCE.places, filter: isPolygon, paint: { 'fill-color': '#17729E', 'fill-opacity': 0.14 } },
    { id: 'alas-lugar-borde', type: 'line', source: SOURCE.places, filter: isPolygon, paint: { 'line-color': '#17729E', 'line-width': 1.5 } },
    { id: 'alas-precision-area', type: 'fill', source: SOURCE.accuracy, paint: { 'fill-color': '#17729E', 'fill-opacity': 0.12, 'fill-outline-color': '#17729E' } },

    // Lo que falta para llegar: celeste, debajo de lo andado, que es azul oscuro.
    { id: LAYER.guideCase, type: 'line', source: SOURCE.guide, layout: round, paint: { 'line-gradient': guideColor(0, night, true), 'line-width': lineWidth(TRAIL.selectedWidth, 4) } },
    { id: LAYER.guide, type: 'line', source: SOURCE.guide, layout: round, paint: { 'line-gradient': guideColor(0, night), 'line-width': lineWidth(TRAIL.selectedWidth, 0.5) } },

    // Todo en azul: fino el de la flota, más oscuro el elegido. Los tramos anteriores a un hueco van más tenues.
    { id: LAYER.trailEdge, type: 'line', source: SOURCE.trails, layout: round, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-opacity': 0.75, 'line-width': lineWidth(TRAIL.width, 2.5) } },
    { id: LAYER.trailOld, type: 'line', source: SOURCE.trails, filter: ['!', ['get', 'actual']], layout: round, paint: { 'line-color': ['get', 'color'], 'line-opacity': TRAIL.oldOpacity, 'line-width': lineWidth(TRAIL.width) } },
    { id: LAYER.trail, type: 'line', source: SOURCE.trails, filter: ['get', 'actual'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-opacity': TRAIL.opacity, 'line-width': lineWidth(TRAIL.width) } },

    { id: LAYER.trailGlow, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': TRAIL.selected, 'line-opacity': glowOpacity(night), 'line-blur': 9, 'line-width': lineWidth(TRAIL.selectedWidth, 16) } },
    { id: LAYER.trackCase, type: 'line', source: SOURCE.track, filter: part('RECORRIDO'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-width': lineWidth(TRAIL.selectedWidth, 3.5) } },
    { id: LAYER.track, type: 'line', source: SOURCE.track, filter: part('RECORRIDO'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': TRAIL.selected, 'line-width': lineWidth(TRAIL.selectedWidth) } },
    { id: LAYER.trailCase, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-width': lineWidth(TRAIL.selectedWidth, 3.5) } },
    { id: LAYER.trailSelected, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': TRAIL.selected, 'line-width': lineWidth(TRAIL.selectedWidth) } },
    // Hueco de señal: gris y punteado, para que no se confunda con recorrido medido.
    { id: 'alas-hueco', type: 'line', source: SOURCE.track, filter: part('HUECO'), paint: { 'line-color': GAP_COLOR, 'line-width': 2.5, 'line-dasharray': [1.5, 2] } },
    {
      id: 'alas-hueco-texto', type: 'symbol', source: SOURCE.track, filter: part('HUECO'), minzoom: 9,
      layout: { 'symbol-placement': 'line-center', 'text-field': 'Sin señal', 'text-font': FONT, 'text-size': 11 },
      paint: text('#374151'),
    },
    { id: 'alas-avance-linea', type: 'line', source: SOURCE.progress, filter: part('RECORRIDO'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0D5B83', 'line-width': 5 } },

    { id: 'alas-lugar-punto', type: 'circle', source: SOURCE.places, filter: isPlace, paint: { 'circle-color': '#17729E', 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } },
    {
      id: 'alas-lugar-nombre', type: 'symbol', source: SOURCE.places, filter: isPlace, minzoom: 7,
      layout: { 'text-field': ['step', ['zoom'], ['get', 'name'], 12, ['concat', ['get', 'name'], '\n', ['get', 'kindLabel']]], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'bottom', 'text-offset': [0, -0.8] },
      paint: text('#0B4A6B'),
    },
    // La casa de ALAS se ve siempre. Aparece cuando su dibujo está listo.
    { id: LAYER.home, type: 'symbol', source: SOURCE.places, filter: ['all', ['==', ['geometry-type'], 'Point'], ['get', 'home']], layout: { visibility: 'none', 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
    { id: 'alas-extremo', type: 'circle', source: SOURCE.ends, paint: { 'circle-color': '#ffffff', 'circle-radius': 6, 'circle-stroke-color': '#0D5B83', 'circle-stroke-width': 3 } },
    {
      id: 'alas-extremo-texto', type: 'symbol', source: SOURCE.ends,
      layout: { 'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': 12, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1, 'text-justify': 'auto' },
      paint: text('#0B4A6B'),
    },
    { id: LAYER.stop, type: 'circle', source: SOURCE.stops, paint: { 'circle-color': ['get', 'color'], 'circle-radius': 8, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
    {
      id: 'alas-parada-texto', type: 'symbol', source: SOURCE.stops, minzoom: 9,
      layout: { 'text-field': ['concat', ['get', 'label'], '\n', ['get', 'duration']], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 1] },
      paint: text('#111827'),
    },

    {
      id: LAYER.cluster, type: 'circle', source: SOURCE.trucks, filter: ['has', 'cantidad'],
      paint: {
        'circle-color': '#0D5B83', 'circle-radius': ['step', ['get', 'cantidad'], 14, 10, 18, 50, 23],
        'circle-stroke-color': ['case', ['>', ['get', 'fallas'], 0], '#dc2626', '#ffffff'], 'circle-stroke-width': 2.5,
      },
    },
    {
      id: 'alas-grupo-cantidad', type: 'symbol', source: SOURCE.trucks, filter: ['has', 'cantidad'],
      layout: { 'text-field': ['to-string', ['get', 'cantidad']], 'text-font': FONT, 'text-size': 12, 'text-allow-overlap': true },
      paint: { 'text-color': '#ffffff' },
    },
    ...truckLayers(SOURCE.trucks, LAYER.truck, 1, ['!', ['has', 'cantidad']]),
    modelLabel(SOURCE.trucks, LAYER.truck, text('#34495E'), ['!', ['has', 'cantidad']]),
    { id: 'alas-elegido-aro', type: 'circle', source: SOURCE.selected, paint: { 'circle-color': '#0D5B83', 'circle-opacity': 0.14, 'circle-radius': 22, 'circle-stroke-color': '#0D5B83', 'circle-stroke-width': 2 } },
    ...truckLayers(SOURCE.selected, LAYER.selected, 1.15),
    modelLabel(SOURCE.selected, LAYER.selected, text('#34495E')),
    { id: LAYER.playback, type: 'circle', source: SOURCE.playback, paint: { 'circle-color': '#0D5B83', 'circle-radius': 10, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } },
  ];
}
