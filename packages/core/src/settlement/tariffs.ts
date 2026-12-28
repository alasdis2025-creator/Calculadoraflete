import type { Tariff, TariffLevel, TariffQuery, Uuid } from '../types.ts';
import { SettlementError } from './errors.ts';

const PRIORITY: readonly TariffLevel[] = ['CAMION', 'PROVEEDOR_RUTA', 'PROVEEDOR_TIPO', 'PROVEEDOR', 'RUTA', 'TIPO', 'GENERAL'];

/** Exige YYYY-MM-DD real: con ese formato, comparar textos es comparar fechas. */
function checkDate(value: string, what: string): string {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (days !== undefined && d >= 1 && d <= days) return value;
  }
  throw new SettlementError('FECHA_INVALIDA', `${what}: se espera una fecha YYYY-MM-DD y llegó "${String(value)}"`);
}

/** Todos los campos cargados deben coincidir; un campo null no restringe. */
function matchesScope(t: Tariff, q: TariffQuery): boolean {
  return (t.truckId === null || t.truckId === q.truckId)
    && (t.providerId === null || t.providerId === q.providerId)
    && (t.vehicleType === null || t.vehicleType === q.vehicleType)
    && (t.routeId === null || t.routeId === q.routeId);
}

/** Nivel según los campos cargados. Si hubiera ruta y tipo a la vez (la base no lo permite), cuenta como ruta. */
function levelOf(t: Tariff): TariffLevel {
  if (t.truckId !== null) return 'CAMION';
  if (t.providerId !== null) return t.routeId !== null ? 'PROVEEDOR_RUTA' : t.vehicleType !== null ? 'PROVEEDOR_TIPO' : 'PROVEEDOR';
  return t.routeId !== null ? 'RUTA' : t.vehicleType !== null ? 'TIPO' : 'GENERAL';
}

/**
 * Tarifa que corresponde a un viaje en `q.date` (fecha local de Asunción; vigencia inclusive en ambos extremos).
 * Decide el nivel más prioritario que tenga alguna tarifa aplicable. Si ahí hay más de una, aunque tengan el mismo
 * precio o distinta moneda, es TARIFA_AMBIGUA: ni se elige una ni se baja al nivel siguiente.
 */
export function resolveTariff(q: TariffQuery, tariffs: Tariff[]): { tariff: Tariff; level: TariffLevel } | { error: 'SIN_TARIFA' | 'TARIFA_AMBIGUA'; candidates: Uuid[] } {
  const date = checkDate(q.date, 'Fecha del viaje');
  const applicable = tariffs.filter((t) => t.active && matchesScope(t, q)
    && checkDate(t.validFrom, `Inicio de vigencia de la tarifa ${t.id}`) <= date
    && (t.validTo === null || date <= checkDate(t.validTo, `Fin de vigencia de la tarifa ${t.id}`)));

  for (const level of PRIORITY) {
    const found = applicable.filter((t) => levelOf(t) === level);
    if (found.length > 1) return { error: 'TARIFA_AMBIGUA', candidates: found.map((t) => t.id).sort() };
    if (found[0]) return { tariff: found[0], level };
  }
  return { error: 'SIN_TARIFA', candidates: [] };
}
