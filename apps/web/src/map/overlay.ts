import type { ExpressionSpecification, FilterSpecification, GeoJSONSourceSpecification, LayerSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { collection } from './features.ts';

export const SOURCE = {
  trucks: 'alas-camiones', selected: 'alas-elegido', accuracy: 'alas-precision', places: 'alas-lugares', stops: 'alas-paradas',
  track: 'alas-recorrido', progress: 'alas-avance', ends: 'alas-extremos', playback: 'alas-reproduccion', trails: 'alas-estelas', light: 'alas-estela-luces', pois: 'alas-puntos',
} as const;
export type SourceId = (typeof SOURCE)[keyof typeof SOURCE];

export const LAYER = {
  cluster: 'alas-grupo', truck: 'alas-camion', selected: 'alas-elegido-camion', stop: 'alas-parada', track: 'alas-recorrido-linea', playback: 'alas-reproduccion-punto',
  trailOld: 'alas-estela-vieja', trail: 'alas-estela', trailSelected: 'alas-estela-elegida', trailEdge: 'alas-estela-borde', trailFlow: 'alas-estela-flujo', trailHalo: 'alas-estela-halo', trailGlow: 'alas-estela-brillo', trailCase: 'alas-estela-elegida-borde', trackCase: 'alas-recorrido-borde', poi: 'alas-punto', home: 'alas-casa',
} as const;

const empty = collection<never, never>([]);

export function overlaySources(): Record<SourceId, GeoJSONSourceSpecification> {
  const plain = (): GeoJSONSourceSpecification => ({ type: 'geojson', data: empty });
  return {
    [SOURCE.places]: plain(), [SOURCE.track]: plain(), [SOURCE.progress]: plain(), [SOURCE.ends]: plain(), [SOURCE.stops]: plain(),
    [SOURCE.accuracy]: plain(), [SOURCE.playback]: plain(), [SOURCE.selected]: plain(),
    [SOURCE.trucks]: plain(),
    [SOURCE.trails]: { ...plain(), lineMetrics: true } as GeoJSONSourceSpecification, [SOURCE.light]: { ...plain(), lineMetrics: true } as GeoJSONSourceSpecification, [SOURCE.pois]: plain(),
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

/** La luz corre siempre los mismos píxeles, los últimos antes del camión: de cerca o de lejos se ve igual de larga e igual de rápida. */
export const FLOW_PX = 620;

/** Una luz con cola larga que recorre la línea hasta el camión. `k` va de 0 (todavía no entró) a 1 (ya salió). */
export const FLOW_OPACITY = 0.95;
export const HALO = '69,176,236';
const COMET = 0.42, NOSE = 0.02;
export function flowStops(k: number): [at: number, alpha: number][] {
  const head = k * (1 + COMET + NOSE) - NOSE;
  const shape: [number, number][] = [[head - COMET, 0], [head - COMET * 0.4, 0.4], [head, 1], [head + NOSE, 0]];
  const alpha = (p: number) => {
    const i = shape.findIndex(([at]) => p < at);
    if (i <= 0) return 0;
    const [[x0, a], [x1, b]] = [shape[i - 1]!, shape[i]!];
    return a + ((b - a) * (p - x0)) / (x1 - x0);
  };
  return [[0, alpha(0)], ...shape.filter(([at]) => at > 0 && at < 1), [1, alpha(1)]];
}
export function flowLight(k: number, rgb = '255,255,255'): ExpressionSpecification {
  return ['interpolate', ['linear'], ['line-progress'], ...flowStops(k).flatMap(([at, a]) => [at, `rgba(${rgb},${a.toFixed(3)})`])] as unknown as ExpressionSpecification;
}

/** La línea hasta `k` (0 a 1) de su largo, con la punta suave: para dibujarla de a poco. */
export function drawnUntil(color: string, k: number): ExpressionSpecification {
  const at = Math.min(0.98, Math.max(0.001, k)), clear = `${color}00`;
  return ['interpolate', ['linear'], ['line-progress'], 0, color, at, color, at + 0.012, clear, 1, clear];
}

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

    // Todo en azul: fino el de la flota, más oscuro el elegido. Los tramos anteriores a un hueco van más tenues.
    { id: LAYER.trailEdge, type: 'line', source: SOURCE.trails, layout: round, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-opacity': 0.75, 'line-width': lineWidth(TRAIL.width, 2.5) } },
    { id: LAYER.trailOld, type: 'line', source: SOURCE.trails, filter: ['!', ['get', 'actual']], layout: round, paint: { 'line-color': ['get', 'color'], 'line-opacity': TRAIL.oldOpacity, 'line-width': lineWidth(TRAIL.width) } },
    { id: LAYER.trail, type: 'line', source: SOURCE.trails, filter: ['get', 'actual'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-opacity': TRAIL.opacity, 'line-width': lineWidth(TRAIL.width) } },

    { id: LAYER.trailGlow, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': TRAIL.selected, 'line-opacity': glowOpacity(night), 'line-blur': 9, 'line-width': lineWidth(TRAIL.selectedWidth, 16) } },
    { id: LAYER.trackCase, type: 'line', source: SOURCE.track, filter: part('RECORRIDO'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-width': lineWidth(TRAIL.selectedWidth, 3.5) } },
    { id: LAYER.track, type: 'line', source: SOURCE.track, filter: part('RECORRIDO'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': TRAIL.selected, 'line-width': lineWidth(TRAIL.selectedWidth) } },
    { id: LAYER.trailCase, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': night ? '#0B1830' : '#ffffff', 'line-width': lineWidth(TRAIL.selectedWidth, 3.5) } },
    { id: LAYER.trailSelected, type: 'line', source: SOURCE.trails, filter: ['==', ['get', 'id'], ''], layout: round, paint: { 'line-color': TRAIL.selected, 'line-width': lineWidth(TRAIL.selectedWidth) } },
    { id: LAYER.trailHalo, type: 'line', source: SOURCE.light, layout: round, paint: { 'line-opacity': night ? 0.75 : 0.6, 'line-blur': 7, 'line-width': lineWidth(TRAIL.selectedWidth, 12), 'line-gradient': flowLight(0, HALO) } },
    { id: LAYER.trailFlow, type: 'line', source: SOURCE.light, layout: round, paint: { 'line-color': '#ffffff', 'line-opacity': FLOW_OPACITY, 'line-width': lineWidth(3.8), 'line-gradient': flowLight(0) } },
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
