import { noPlate } from './fleet.ts';
import { plain } from './search.ts';
import type { Driver, Truck } from './types.ts';

export interface Board { trucks: Truck[]; drivers: Driver[]; /** Choferes que no están en ningún camión. */ free: Driver[]; /** Camiones sin chofer. */ alone: Truck[] }
/** La flota de un proveedor: qué camiones tiene, con quién, y qué falta unir. */
export function boardOf(providerId: string, trucks: Truck[], drivers: Driver[]): Board {
  const mine = trucks.filter((t) => t.providerId === providerId && t.status !== 'INACTIVO'), people = drivers.filter((d) => d.providerId === providerId && d.active), busy = new Set(mine.map((t) => t.driverId));
  return { trucks: mine, drivers: people, free: people.filter((d) => !busy.has(d.id)), alone: mine.filter((t) => !t.driverId) };
}
/** Lo que falta cargar en su flota. El camión habitual es opcional: en la app cada conductor elige. */
export const lacks = (b: Board) => ({ plates: b.trucks.filter((t) => noPlate(t.plate)), users: b.drivers.filter((d) => !d.userId) });
/** "Ana María Núñez" → "ana.nunez"; si ya está, con un número. */
export function usernameFor(name: string, taken: string[]): string {
  const w = plain(name).split(/\s+/).map((x) => x.replace(/[^a-z0-9]/g, '')).filter(Boolean), base = [w[0], w.length > 1 ? w.at(w.length > 3 ? -2 : -1) : ''].filter(Boolean).join('.').slice(0, 36), used = new Set(taken.map((t) => t.toLowerCase()));
  if (!base || !used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(base + i)) return base + i;
}
export interface Move { truckId: string; driverId: string | null }
/** Pasar un chofer de un camión (o de los libres) a otro. Sin destino, queda libre. */
export const movesFor = (driverId: string, from: string | null, to: string | null): Move[] => (from === to ? [] : [...(from ? [{ truckId: from, driverId: null }] : []), ...(to ? [{ truckId: to, driverId }] : [])]);

export interface Unit { plate: string; vehicleType: string; driverName: string; driverPhone: string }
export const UNIT: Unit = { plate: '', vehicleType: 'CAMION_MEDIANO', driverName: '', driverPhone: '' };
/** Qué falta en cada fila. Las primeras `trucks` llevan camión y las primeras `drivers`, chofer. */
export function unitErrors(rows: Unit[], trucks: number, drivers: number): { plate?: string; driverName?: string }[] {
  const key = (s: string) => s.toUpperCase().replace(/\s+/g, ''), plates = rows.slice(0, trucks).map((r) => key(r.plate));
  return rows.map((r, i) => ({
    ...(i < trucks && !plates[i] ? { plate: 'Falta la chapa.' } : i < trucks && plates.indexOf(plates[i]!) !== i ? { plate: 'Repetida.' } : {}),
    ...(i < drivers && !r.driverName.trim() ? { driverName: 'Falta el nombre.' } : {}),
  }));
}
export const unitsBody = (rows: Unit[], trucks: number, drivers: number) => rows.slice(0, Math.max(trucks, drivers)).map((r, i) => ({ ...(i < trucks ? { plate: r.plate.trim(), vehicleType: r.vehicleType } : {}), ...(i < drivers ? { driverName: r.driverName.trim(), driverPhone: r.driverPhone.trim() || null } : {}) }));
