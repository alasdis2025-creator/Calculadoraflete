import { describe, expect, it } from 'vitest';
import type { Driver, Provider, Truck } from '../../lib/types.ts';
import { fleetHits } from './FleetSearch.tsx';

const providers = [{ id: 'bg', legalName: 'BG', ruc: null, active: true }, { id: 'sl', legalName: 'SL', ruc: '80012345-6', active: true }] as Provider[];
const trucks = [
  { id: 't1', plate: 'AADK383', model: 'BG MOVIL 33', providerId: 'bg', status: 'ACTIVO', driverId: 'd1', driverName: 'Ana Núñez' },
  { id: 't2', plate: 'AAJK690', model: 'SL SCANIA 114 ROJO', providerId: 'sl', status: 'ACTIVO', driverId: null },
  { id: 't3', plate: 'XXX111', model: 'BG VIEJO', providerId: 'bg', status: 'INACTIVO', driverId: null },
] as Truck[];
const drivers = [{ id: 'd1', fullName: 'Ana Núñez', providerId: 'bg', active: true, phone: null }, { id: 'd2', fullName: 'Luis Paz', providerId: 'sl', active: true, phone: null }] as Driver[];
const at = (s: string) => fleetHits(s, providers, trucks, drivers).map((h) => h.id);

describe('buscador de la flota', () => {
  it('sin texto no propone nada', () => expect(at(' ')).toEqual([]));
  it('por descripción, chapa y palabras sueltas', () => { expect(at('movil 33')).toEqual(['t1']); expect(at('aajk-690')).toEqual(['t2']); expect(at('rojo sl')).toEqual(['t2']); });
  it('proveedor: él, sus camiones y sus conductores; los dados de baja no', () => expect(at('bg')).toEqual(['bg', 't1', 'd1']));
  it('encuentra los que no tienen chapa', () => expect(fleetHits('sin chapa', providers, [...trucks, { ...trucks[1]!, id: 't4', plate: 'SINCHAPA33', model: 'CL SEMI' }], drivers).map((h) => [h.id, h.note])).toEqual([['t4', 'Sin chapa · SL']]));
  it('entiende lo que falta', () => { expect(at('sin ruc')).toEqual(['bg']); expect(at('sin conductor')).toEqual(['t2']); expect(at('sin camion')).toEqual(['d2']); expect(at('sin usuario')).toEqual(['d1', 'd2']); });
  it('un conductor lleva a su propia ficha, tenga o no camión habitual', () => { expect(fleetHits('nunez', providers, trucks, drivers).find((h) => h.group === 'Conductores')?.ficha).toBe('d1'); expect(fleetHits('luis', providers, trucks, drivers)[0]?.ficha).toBe('d2'); });
});
