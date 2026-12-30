import type { LiveTruck, Provider } from './types.ts';
import { finds } from './search.ts';

export type ProviderUse = 'EN_USO' | 'DISPONIBLE' | 'INACTIVO';
export interface ProviderRow { id: string; name: string; use: ProviderUse; total: number; active: number; distanceM: number }
/** En uso = tiene algún camión en viaje ahora, aunque se lo haya dado de baja: ese viaje sigue. */
export function providerRows(providers: readonly Provider[], trucks: readonly LiveTruck[]): ProviderRow[] {
  const by = new Map(providers.map((p): [string, ProviderRow] => [p.id, { id: p.id, name: p.legalName, use: p.active ? 'DISPONIBLE' : 'INACTIVO', total: 0, active: 0, distanceM: 0 }]));
  for (const t of trucks) {
    const row = by.get(t.providerId);
    if (!row) continue;
    row.total++;
    if (t.tripId) { row.active++; row.distanceM += t.distanceM; row.use = 'EN_USO'; }
  }
  return [...by.values()].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}
/** Busca por empresa y por sus camiones: descripción, chapa o conductor. */
export function findProviders(rows: readonly ProviderRow[], trucks: readonly LiveTruck[], find: string): ProviderRow[] {
  if (!find.trim()) return [...rows];
  const own = new Set(trucks.filter((t) => finds(find, t.providerName, t.truckName, t.plate, t.driverName)).map((t) => t.providerId));
  return rows.filter((r) => finds(find, r.name) || own.has(r.id));
}
