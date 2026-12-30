import { describe, expect, it } from 'vitest';
import { findProviders, type ProviderRow } from './providers.ts';
import type { LiveTruck } from './types.ts';

const row = (id: string, name: string): ProviderRow => ({ id, name, use: 'DISPONIBLE', total: 1, active: 0, distanceM: 0 });
const rows = [row('a', 'TRANSRÁPIDO'), row('b', 'BG'), row('c', 'SAN FRANCISCO')];
const trucks = [{ plate: 'AADK383', truckName: 'BG MOVIL 33', providerId: 'b', driverName: 'José Núñez' }, { plate: 'AABS856', providerId: 'c', driverName: null }] as LiveTruck[];
const ids = (find: string) => findProviders(rows, trucks, find).map((r) => r.id).join('');

describe('buscar proveedores', () => {
  it('sin texto están todos', () => { expect(ids('')).toBe('abc'); expect(ids('  ')).toBe('abc'); });
  it('por nombre, sin acentos ni mayúsculas', () => { expect(ids('rapido')).toBe('a'); expect(ids(' san ')).toBe('c'); });
  it('por descripción del camión', () => { expect(ids('movil 33')).toBe('b'); expect(ids('33 bg')).toBe('b'); });
  it('por chapa o conductor', () => { expect(ids('dk38')).toBe('b'); expect(ids('nunez')).toBe('b'); });
  it('si no hay, ninguno', () => expect(ids('zzz')).toBe(''));
});
