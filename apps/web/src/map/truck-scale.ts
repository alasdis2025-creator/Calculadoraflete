import type { TruckSize } from './types.ts';

export const TRUCK_SIZES: readonly TruckSize[] = ['CHICO', 'GRANDE', 'ABIERTO'];

/** Largo en pantalla cuando el mapa está lejos y el camión real no se vería. */
export const FAR_PX: Record<TruckSize, number> = { GRANDE: 56, CHICO: 46, ABIERTO: 53 };
export const TRUCK_LENGTH_M: Record<TruckSize, number> = { GRANDE: 9.6, CHICO: 6, ABIERTO: 8.4 };
/** De lejos se ensancha: a escala, el grande mediría 15 px de ancho. */
const FAR_WIDE: Record<TruckSize, number> = { GRANDE: 1.2, CHICO: 1.12, ABIERTO: 1.18 };
/** Inclinación mínima con que se ve un camión. En el mapa plano se recuesta esto; con la vista 3D, nada. */
const MIN_VIEW_DEG = 50;

export interface TruckScale { /** Píxeles por metro del modelo a lo largo y a lo ancho/alto. */ along: number; across: number; lengthPx: number; }

/** De lejos, tamaño fijo en pantalla; al acercarse pasa sin saltos a la escala real del mapa. */
export function truckScale(size: TruckSize, pxPerMeter: number): TruckScale {
  const far = FAR_PX[size];
  const lengthPx = (far ** 4 + (TRUCK_LENGTH_M[size] * pxPerMeter) ** 4) ** 0.25;
  const along = lengthPx / TRUCK_LENGTH_M[size];
  return { along, across: along * (1 + (FAR_WIDE[size] - 1) * (far / lengthPx) ** 2), lengthPx };
}

export const leanRad = (pitchDeg: number) => (Math.max(0, MIN_VIEW_DEG - pitchDeg) * Math.PI) / 180;
