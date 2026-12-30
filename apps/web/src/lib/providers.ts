import type { LiveTruck, Provider } from './types.ts';
import { plain } from './users.ts';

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
/** Busca por nombre de la empresa, chapa o conductor. */
export function findProviders(rows: readonly ProviderRow[], trucks: readonly LiveTruck[], find: string): ProviderRow[] {
  const word = plain(find.trim());
  if (!word) return [...rows];
  const own = new Set(trucks.filter((t) => plain(t.plate).includes(word) || plain(t.driverName ?? '').includes(word)).map((t) => t.providerId));
  return rows.filter((r) => plain(r.name).includes(word) || own.has(r.id));
}
