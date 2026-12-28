import type { VehicleType } from '@alas/core/types';
import type { LiveTruck, TruckSize } from './types.ts';
import { truckStatus } from '../map/truck-status.ts';
import type { TruckStatus } from '../map/types.ts';

export type Filter = 'TODOS' | 'EN_VIAJE' | TruckStatus;
/** Un camión sin viaje no se rastrea: no cuenta como detenido ni como falla de GPS o de internet. */
export const matches = (t: LiveTruck, f: Filter) => f === 'TODOS' || (t.tripId !== null && (f === 'EN_VIAJE' || truckStatus(t) === f));

/** El tamaño que le toca a un camión si nadie lo eligió: la misma regla que la API. */
export const sizeFor = (v: VehicleType | string): TruckSize => (['CAMIONETA', 'FURGON', 'CAMION_LIVIANO'].includes(v) ? 'CHICO' : 'GRANDE');
/** Una API anterior no lo informa: se dibuja grande. */
export const sizeOf = (t: { size?: TruckSize | undefined }): TruckSize => t.size ?? 'GRANDE';
/** Aplica los tamaños que se están guardando: se ven antes de que responda la API y, si falla, vuelven solos. */
export function withSizes(trucks: LiveTruck[], saving: readonly { id: string; size: TruckSize }[]): LiveTruck[] {
  if (!saving.length) return trucks;
  const by = new Map(saving.map((s) => [s.id, s.size]));
  return trucks.map((t) => { const size = by.get(t.truckId); return size ? { ...t, size } : t; });
}

/** Camiones en viaje y totales de cada proveedor, primero los que más tienen en viaje. */
export function byProvider(trucks: LiveTruck[]) {
  const by = new Map<string, { id: string; name: string; active: number; total: number }>();
  for (const t of trucks) {
    const g = by.get(t.providerId) ?? { id: t.providerId, name: t.providerName, active: 0, total: 0 };
    g.total++;
    if (t.tripId) g.active++;
    by.set(t.providerId, g);
  }
  return [...by.values()].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}

/** Porcentaje de cada parte, en enteros que siempre suman 100. Sin nada que repartir, todos cero. */
export function percents(values: readonly number[]): number[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (!total) return values.map(() => 0);
  const exact = values.map((v) => (v / total) * 100), out = exact.map(Math.floor);
  const left = 100 - out.reduce((a, b) => a + b, 0);
  for (const { i } of exact.map((v, i) => ({ i, rest: v - Math.floor(v) })).sort((a, b) => b.rest - a.rest || a.i - b.i).slice(0, left)) out[i]!++;
  return out;
}
