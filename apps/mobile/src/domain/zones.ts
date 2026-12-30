/** Zonas de descarga del mapa. OpenFreeMap permite hasta 3.000 teselas y 50 MB por descarga, iniciada por la persona: la app nunca la empieza sola. */
export const MAX_TILES = 3000;
export const MAX_BYTES = 50 * 1024 * 1024;

export interface Zone { id: string; name: string; detail: string; bounds: [west: number, south: number, east: number, north: number]; minZoom: number; maxZoom: number }

const z = (id: string, name: string, detail: string, bounds: Zone['bounds'], maxZoom: number, minZoom = 8): Zone => ({ id, name, detail, bounds, minZoom, maxZoom });
/** Recuadros aproximados para manejar, no límites departamentales. */
export const ZONES: Zone[] = [
  z('pais', 'Todo Paraguay', 'Solo rutas principales', [-62.7, -27.7, -54.2, -19.2], 10, 0),
  z('asuncion', 'Asunción y Central', 'Con calles', [-57.75, -25.7, -57.0, -24.95], 14),
  z('cordillera-caaguazu', 'Cordillera y Caaguazú', 'Rutas y caminos', [-57.3, -25.8, -55.4, -24.6], 13),
  z('este', 'Alto Paraná', 'Ciudad del Este, Hernandarias', [-55.6, -26.3, -54.4, -24.4], 13),
  z('itapua', 'Itapúa', 'Encarnación, Hohenau', [-57.0, -27.5, -54.8, -26.2], 13),
  z('sur', 'Misiones y Ñeembucú', 'San Juan Bautista, Pilar', [-58.7, -27.6, -56.6, -26.1], 13),
  z('centro-sur', 'Paraguarí, Guairá y Caazapá', 'Villarrica, Caazapá', [-57.5, -26.5, -55.6, -25.3], 13),
  z('san-pedro', 'San Pedro', 'San Estanislao, Santa Rosa', [-57.6, -25.0, -55.8, -23.3], 13),
  z('canindeyu', 'Canindeyú', 'Salto del Guairá, Curuguaty', [-55.9, -24.9, -54.2, -23.7], 13),
  z('amambay', 'Amambay', 'Pedro Juan Caballero', [-56.8, -23.6, -55.3, -22.0], 13),
  z('concepcion', 'Concepción', 'Concepción, Vallemí', [-58.1, -23.7, -56.3, -22.0], 13),
  z('bajo-chaco', 'Bajo Chaco', 'Villa Hayes, Pozo Colorado', [-59.0, -25.4, -57.3, -23.3], 13),
  z('chaco-central', 'Chaco central', 'Filadelfia, Loma Plata, Mcal. Estigarribia', [-62.0, -24.0, -58.5, -21.0], 12),
  z('chaco-norte', 'Alto Chaco', 'Fuerte Olimpo, Bahía Negra', [-62.7, -22.0, -57.8, -19.2], 12),
];

const tileX = (lon: number, zoom: number): number => Math.floor(((lon + 180) / 360) * 2 ** zoom);
const tileY = (lat: number, zoom: number): number => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** zoom); };

export function tileCount(zone: Zone): number {
  const [w, s, e, n] = zone.bounds;
  let sum = 0;
  for (let k = zone.minZoom; k <= zone.maxZoom; k++) sum += (tileX(e, k) - tileX(w, k) + 1) * (tileY(s, k) - tileY(n, k) + 1);
  return sum;
}

/** La zona con más detalle donde está el teléfono. Sin posición, o fuera de todas, la de la central. */
export function zoneAt(at: { lat: number; lon: number } | null): Zone {
  const size = (z: Zone) => (z.bounds[2] - z.bounds[0]) * (z.bounds[3] - z.bounds[1]);
  const inside = at ? ZONES.filter((z) => z.id !== 'pais' && at.lon >= z.bounds[0] && at.lon <= z.bounds[2] && at.lat >= z.bounds[1] && at.lat <= z.bounds[3]) : [];
  return inside.sort((a, b) => b.maxZoom - a.maxZoom || size(a) - size(b))[0] ?? ZONES.find((z) => z.id === 'asuncion')!;
}
