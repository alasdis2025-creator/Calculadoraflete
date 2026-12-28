import type { Currency, SettlementLine, Tariff, TariffLevel } from '@alas/core/types';
import { computeLine, resolveTariff, SettlementError } from '@alas/core/settlement';
import { dayPy } from './format.ts';
import type { TripDetail } from './types.ts';

export type Estimate =
  | { ok: true; line: SettlementLine; level: TariffLevel; currency: Currency; /** Adicionales en otra moneda: el viaje no se puede liquidar así. */ otherCurrency: boolean }
  | { ok: false; message: string; /** Se arregla en Ajustes, Tarifas. */ tariff?: boolean };

/** Lo que se pagaría por el viaje hoy, con el mismo cálculo que usa el servidor. El importe definitivo se fija al liquidar. */
export function estimateTrip(t: TripDetail, tariffs: Tariff[]): Estimate {
  if (!t.startedAt) return { ok: false, message: 'Sin fecha de salida.' };
  try {
    const r = resolveTariff({ truckId: t.truckId, providerId: t.providerId, vehicleType: t.vehicleType, routeId: t.routeId, date: dayPy(t.startedAt) }, tariffs);
    if ('error' in r) return { ok: false, tariff: true, message: r.error === 'SIN_TARIFA' ? 'Sin tarifa vigente.' : 'Dos tarifas vigentes: cerrá una.' };
    const { currency, pricePerKm, fixedMinor } = r.tariff;
    if (pricePerKm !== null && t.recognizedM === null) return { ok: false, message: 'Sin km reconocidos.' };
    const mine = t.extras.filter((e) => e.currency === currency);
    const line = computeLine({ recognizedM: t.recognizedM, pricePerKm, fixedMinor, currency, extras: mine.map((e) => ({ kind: e.kind, amountMinor: BigInt(e.amountMinor), reason: e.reason })) });
    return { ok: true, line, level: r.level, currency, otherCurrency: mine.length !== t.extras.length };
  } catch (e) {
    return { ok: false, message: e instanceof SettlementError ? e.message : 'No se pudo calcular.' };
  }
}
