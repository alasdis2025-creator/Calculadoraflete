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

interface Named { plate?: string | null | undefined; /** Descripción que le puso la oficina. */ truckName?: string | null | undefined }
/** Cómo se lo nombra: su descripción; sin ella, la chapa. */
export const nameOf = (t: Named): string => t.truckName || t.plate || '';
/** Los que todavía no la tienen se guardan como SINCHAPA más un número, porque la chapa no se puede repetir. */
export const noPlate = (p: string) => /^SINCHAPA\d+$/.test(p);
const plateText = (p: string) => (noPlate(p) ? 'Sin chapa' : p);
/** Con qué se guarda el próximo sin chapa. */
export const nextNoPlate = (trucks: { plate: string }[]): string => `SINCHAPA${Math.max(0, ...trucks.flatMap((t) => (noPlate(t.plate) ? [Number(t.plate.slice(8))] : []))) + 1}`;
/** La chapa, cuando no es ya el nombre. */
export const plateOf = (t: Named): string | null => (t.truckName && t.plate ? plateText(t.plate) : null);
/** "BG MOVIL 33 · AADK383": en listas para elegir y en títulos. */
export const fullName = (t: Named): string => [nameOf(t), plateOf(t)].filter(Boolean).join(' · ');
/** Segunda línea: la chapa y lo que se quiera sumar. */
export const under = (t: Named, ...more: (string | null | undefined | false)[]): string => [plateOf(t), ...more].filter(Boolean).join(' · ');
/** Un camión del catálogo guarda la descripción en model. */
export const named = (t: { plate: string; model?: string | null }): Named => ({ plate: t.plate, truckName: t.model });
export const byName = (a: Named, b: Named) => nameOf(a).localeCompare(nameOf(b), 'es', { numeric: true });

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

