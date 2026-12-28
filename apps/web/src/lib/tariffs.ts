import type { Currency, Tariff, TariffLevel } from '@alas/core/types';
import { money, price } from './format.ts';

/** "Gs. 4.800 por km" o "Gs. 600.000 por viaje". */
export const priceText = (t: { pricePerKm: string | null; fixedMinor: string | bigint | null }, c: Currency) => (t.fixedMinor != null ? `${money(t.fixedMinor, c)} por viaje` : `${price(t.pricePerKm, c)} por km`);

type Scope = Pick<Tariff, 'truckId' | 'providerId' | 'vehicleType' | 'routeId'>;
/** Mismo orden que resolveTariff: gana la primera que aplica. */
export const LEVELS: TariffLevel[] = ['CAMION', 'PROVEEDOR_RUTA', 'PROVEEDOR_TIPO', 'PROVEEDOR', 'RUTA', 'TIPO', 'GENERAL'];
export const NEEDS: Record<TariffLevel, (keyof Scope)[]> = { CAMION: ['truckId'], PROVEEDOR_RUTA: ['providerId', 'routeId'], PROVEEDOR_TIPO: ['providerId', 'vehicleType'], PROVEEDOR: ['providerId'], RUTA: ['routeId'], TIPO: ['vehicleType'], GENERAL: [] };
export function levelOf(t: Scope): TariffLevel {
  if (t.truckId) return 'CAMION';
  if (t.providerId) return t.routeId ? 'PROVEEDOR_RUTA' : t.vehicleType ? 'PROVEEDOR_TIPO' : 'PROVEEDOR';
  return t.routeId ? 'RUTA' : t.vehicleType ? 'TIPO' : 'GENERAL';
}
export type Validity = 'VIGENTE' | 'FUTURA' | 'CERRADA';
/** `today` = YYYY-MM-DD en Paraguay. Las dos puntas del período están incluidas. */
export const validity = (t: Pick<Tariff, 'validFrom' | 'validTo' | 'active'>, today: string): Validity => (!t.active || (t.validTo !== null && t.validTo < today) ? 'CERRADA' : t.validFrom > today ? 'FUTURA' : 'VIGENTE');
