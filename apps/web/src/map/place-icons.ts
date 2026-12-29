import type { Map as MapLibreMap } from 'maplibre-gl';
import { POI, drawIcon } from './pois.ts';
import type { PoiKind } from './types.ts';

/** Referencias del mapa base, todas en un solo color: el color queda para los camiones y los puntos que se eligen. Trazos de Lucide (ISC), en una caja de 24 × 24. */
const PLACE_ICONS = {
  TIENDA: ['M16 10a4 4 0 0 1-8 0', 'M3.103 6.034h17.794', 'M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z'],
  ESTUDIO: ['M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z', 'M22 10v6', 'M6 12.5V16a6 3 0 0 0 12 0v-3.5'],
  IGLESIA: ['M10 9h4', 'M12 7v5', 'M14 21v-3a2 2 0 0 0-4 0v3', 'm18 9 3.52 2.147a1 1 0 0 1 .48.854V19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6.999a1 1 0 0 1 .48-.854L6 9', 'M6 21V7a1 1 0 0 1 .376-.782l5-3.999a1 1 0 0 1 1.249.001l5 4A1 1 0 0 1 18 7v14'],
  BANCO: ['M10 18v-7', 'M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z', 'M14 18v-7', 'M18 18v-7', 'M3 22h18', 'M6 18v-7'],
  HOTEL: ['M2 4v16', 'M2 8h18a2 2 0 0 1 2 2v10', 'M2 17h20', 'M6 8v9'],
  VERDE: ['M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z', 'M12 19v3'],
  DEPORTE: ['M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2', 'M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2', 'M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3', 'M4 22h16', 'M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z', 'M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3'],
  EDIFICIO: ['M10 12h4', 'M10 8h4', 'M14 21v-3a2 2 0 0 0-4 0v3', 'M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2', 'M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16'],
  AVION: ['M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2'],
  COMBUSTIBLE: POI.COMBUSTIBLE.paths, SALUD: POI.SALUD.paths, COMIDA: POI.COMIDA.paths,
} satisfies Record<string, string[]>;
export type PlaceIcon = keyof typeof PLACE_ICONS;
export const placeIcon = (k: PlaceIcon) => `alas-ref-${k}`;
export const ONE_WAY = 'alas-sentido';
export const TREES = 'alas-arboles';

/** Clases de OpenMapTiles que se muestran, con su ícono. Las demás (portones, piletas, estacionamientos) solo ensucian. */
export const PLACE_CLASSES: Record<Exclude<PlaceIcon, 'AVION'>, string[]> = {
  COMBUSTIBLE: ['fuel'],
  SALUD: ['hospital', 'pharmacy', 'doctors', 'dentist'],
  TIENDA: ['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'butcher', 'car', 'hairdresser', 'laundry', 'bicycle', 'veterinary'],
  COMIDA: ['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'bakery', 'ice_cream'],
  ESTUDIO: ['school', 'college', 'library'],
  IGLESIA: ['place_of_worship'],
  BANCO: ['bank'],
  HOTEL: ['lodging'],
  VERDE: ['park', 'garden', 'golf', 'zoo'],
  DEPORTE: ['stadium', 'sports_centre'],
  EDIFICIO: ['town_hall', 'police', 'fire_station', 'post', 'museum', 'theatre', 'border_control', 'harbor', 'monument', 'attraction'],
};

const NAMES: Partial<Record<keyof typeof PLACE_CLASSES, string>> = { TIENDA: 'Comercio', ESTUDIO: 'Educación', IGLESIA: 'Templo', BANCO: 'Banco', HOTEL: 'Hotel', VERDE: 'Parque', DEPORTE: 'Deporte', EDIFICIO: 'Institución' };
/** Qué es una referencia, según su clase, para la ficha que se abre al tocarla. */
export function describePlace(placeClass: string): { kind: PoiKind | 'OTRO'; detail: string } {
  if (placeClass === 'police') return { kind: 'POLICIA', detail: '' };
  const group = (Object.keys(PLACE_CLASSES) as (keyof typeof PLACE_CLASSES)[]).find((k) => PLACE_CLASSES[k].includes(placeClass));
  return group === 'COMBUSTIBLE' || group === 'SALUD' || group === 'COMIDA' ? { kind: group, detail: '' } : { kind: 'OTRO', detail: (group && NAMES[group]) ?? '' };
}

export function addPlaceIcons(map: MapLibreMap, night: boolean): void {
  const put = (id: string, image: ImageData | null) => { if (image && !map.hasImage(id)) map.addImage(id, image, { pixelRatio: 2 }); };
  for (const kind of Object.keys(PLACE_ICONS) as PlaceIcon[]) {
    put(placeIcon(kind), drawIcon(44, 44, (c) => {
      c.beginPath(); c.arc(22, 22, 19, 0, Math.PI * 2);
      c.fillStyle = night ? '#3B5B88' : '#7F98C4'; c.fill();
      c.lineWidth = 3; c.strokeStyle = night ? '#0E1D33' : '#ffffff'; c.stroke();
      c.translate(10.6, 10.6); c.scale(0.95, 0.95);
      c.lineWidth = 2.3; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = night ? '#D6E4F2' : '#ffffff';
      for (const d of PLACE_ICONS[kind]) c.stroke(new Path2D(d));
    }));
  }
  // Apunta a la derecha: sobre una línea, es el sentido en que está dibujada.
  put(ONE_WAY, drawIcon(32, 24, (c) => {
    c.lineWidth = 3; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = night ? '#C4D2E6' : '#8398C2';
    c.stroke(new Path2D('M5 12H26M18 5L26 12L18 19'));
  }));
  // Se repite como un mosaico: las copas no tocan los bordes.
  put(TREES, drawIcon(96, 96, (c) => {
    // Cada copa son cuatro lóbulos y una luz arriba a la izquierda.
    for (const [x, y, r] of [[12, 14, 5], [34, 9, 4], [57, 16, 5.5], [82, 11, 4.5], [22, 36, 4.5], [46, 38, 5], [70, 34, 4], [87, 42, 5], [10, 60, 5], [34, 62, 5.5], [58, 58, 4.5], [78, 66, 5.5], [20, 84, 4], [47, 84, 5], [69, 86, 4.5], [88, 87, 4]] as const) {
      const lobes = (dx: number, dy: number, k: number, color: string) => { c.beginPath(); for (const [a, b] of [[-0.5, 0], [0.5, 0], [0, -0.55], [0, 0.5]] as const) { c.moveTo(x + dx + a * r + r * k, y + dy + b * r); c.arc(x + dx + a * r, y + dy + b * r, r * k, 0, Math.PI * 2); } c.fillStyle = color; c.fill(); };
      lobes(1.6, 2, 0.68, night ? 'rgba(6,16,30,.3)' : 'rgba(110,132,176,.2)');
      lobes(0, 0, 0.68, night ? '#1F4652' : '#BFD0E6');
      lobes(-0.8, -1, 0.34, night ? '#285662' : '#CEDBEE');
    }
  }));
}
