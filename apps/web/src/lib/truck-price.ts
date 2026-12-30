import { resolveTariff } from '@alas/core/settlement';
import type { Tariff, TariffLevel } from '@alas/core/types';
import type { TariffRow, Truck } from './types.ts';

type Of = Pick<Truck, 'id' | 'providerId' | 'vehicleType'>;
export interface TruckPrice { tariff: TariffRow; level: TariffLevel; own: boolean }
/** Lo que cobra hoy: su precio propio o el que le toca por su proveedor, su tipo o el general. Las tarifas por ruta dependen del viaje y no entran. */
export function priceFor(t: Of, tariffs: TariffRow[], today: string): TruckPrice | null {
  const r = resolveTariff({ truckId: t.id, providerId: t.providerId, vehicleType: t.vehicleType, routeId: null, date: today }, tariffs as unknown as Tariff[]);
  return 'error' in r ? null : { tariff: r.tariff as unknown as TariffRow, level: r.level, own: r.level === 'CAMION' };
}
/** El que regiría sin precio propio. */
export const priceWithoutOwn = (t: Of, tariffs: TariffRow[], today: string) => priceFor(t, tariffs.filter((x) => !x.truckId), today);
/** Un cambio de precio propio ya cargado para más adelante. */
export const nextPrice = (t: Of, tariffs: TariffRow[], today: string): TariffRow | null => tariffs.filter((x) => x.active && x.truckId === t.id && x.validFrom > today).sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0] ?? null;
