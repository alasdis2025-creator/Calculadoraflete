import { describe, expect, it } from 'vitest';
import { boardOf, lacks, movesFor, UNIT, unitErrors, unitsBody, usernameFor } from '../src/lib/board.ts';
import { nextNoPlate } from '../src/lib/fleet.ts';
import { buildBody, toValues, validate, type FieldDef } from '../src/lib/form.ts';
import { truckFields } from '../src/screens/settings/fields.ts';
import { nextPrice, priceFor, priceWithoutOwn } from '../src/lib/truck-price.ts';
import type { Driver, TariffRow, Truck } from '../src/lib/types.ts';
import { noticeIcon } from '../src/chat/useNotices.tsx';
import { findOptions, listOptions } from '../src/ui/Select.tsx';

const truck = (id: string, over: Partial<Truck> = {}) => ({ id, plate: id, providerId: 'p1', vehicleType: 'FURGON', status: 'ACTIVO', driverId: null, ...over }) as Truck;
const driver = (id: string, over: Partial<Driver> = {}) => ({ id, fullName: id, providerId: 'p1', active: true, ...over }) as Driver;
describe('tablero del proveedor', () => {
  it('muestra solo lo suyo y qué falta unir', () => {
    const b = boardOf('p1', [truck('a', { driverId: 'x' }), truck('b'), truck('c', { providerId: 'p2' }), truck('d', { status: 'INACTIVO', driverId: 'z' })], [driver('x'), driver('y'), driver('z'), driver('w', { active: false }), driver('q', { providerId: 'p2' })]);
    expect([b.trucks, b.drivers, b.free, b.alone].map((l) => l.map((x) => x.id))).toEqual([['a', 'b'], ['x', 'y', 'z'], ['y', 'z'], ['b']]);
  });
  it('pasar un chofer deja libre el camión de antes; soltarlo en el mismo lugar no hace nada', () => {
    expect(movesFor('x', null, 'b')).toEqual([{ truckId: 'b', driverId: 'x' }]); expect(movesFor('x', 'a', 'b')).toEqual([{ truckId: 'a', driverId: null }, { truckId: 'b', driverId: 'x' }]);
    expect(movesFor('x', 'a', null)).toEqual([{ truckId: 'a', driverId: null }]); expect(movesFor('x', 'a', 'a')).toEqual([]); expect(movesFor('x', null, null)).toEqual([]);
  });
  it('las filas llevan camión, chofer o los dos según cuántos se pidieron', () => {
    const rows = [{ ...UNIT, plate: 'aaa 1', driverName: 'Ana' }, { ...UNIT, plate: 'AAA1', driverName: 'no va' }];
    expect(unitErrors(rows, 2, 1)).toEqual([{}, { plate: 'Repetida.' }]); expect(unitErrors([UNIT], 0, 1)).toEqual([{ driverName: 'Falta el nombre.' }]);
    expect(unitsBody(rows, 2, 1)).toEqual([{ plate: 'aaa 1', vehicleType: 'CAMION_MEDIANO', driverName: 'Ana', driverPhone: null }, { plate: 'AAA1', vehicleType: 'CAMION_MEDIANO' }]);
  });
});
describe('lo que falta y lo que se completa solo', () => {
  it('avisa chapas y usuarios que faltan; el camión habitual no es una falta', () => {
    const l = lacks(boardOf('p1', [truck('SINCHAPA3'), truck('AAA1')], [driver('x', { userId: 'u' }), driver('y')]));
    expect([l.plates.map((t) => t.id), l.users.map((d) => d.id)]).toEqual([['SINCHAPA3'], ['y']]);
  });
  it('propone un usuario con el nombre, sin repetir', () => {
    expect(usernameFor('Ana Núñez', [])).toBe('ana.nunez'); expect(usernameFor(' ana  núñez ', ['Ana.Nunez', 'ana.nunez2'])).toBe('ana.nunez3');
    expect(usernameFor('Juan Carlos Pérez Gómez', [])).toBe('juan.perez'); expect(usernameFor('Luis', [])).toBe('luis'); expect(usernameFor('  ', ['x'])).toBe('');
  });
  it('sin chapa: se ve vacía, se guarda con el número que sigue y no se toca si no se cambió', () => {
    const fields = truckFields([], false, [{ plate: 'SINCHAPA7' }, { plate: 'AAA1' }]), row = { model: 'BG 33', plate: 'SINCHAPA7', vehicleType: 'TRACTO', size: 'GRANDE', status: 'ACTIVO' }, seen = toValues(fields, row);
    expect(nextNoPlate([])).toBe('SINCHAPA1'); expect(seen['plate']).toBe('');
    expect(buildBody(fields, seen, row)).toEqual({}); expect(buildBody(fields, { ...seen, plate: 'BBB222' }, row)).toEqual({ plate: 'BBB222' });
    expect(buildBody(fields, { ...toValues(fields, null), model: 'Nuevo' }, null)).toMatchObject({ model: 'Nuevo', plate: 'SINCHAPA8', status: 'ACTIVO' });
  });
});
describe('precio del camión', () => {
  const rate = (id: string, over: Partial<TariffRow>) => ({ id, truckId: null, providerId: null, vehicleType: null, routeId: null, pricePerKm: '1000', fixedMinor: null, currency: 'PYG', validFrom: '2026-01-01', validTo: null, active: true, ...over }) as TariffRow;
  const list = [rate('g', {}), rate('p', { providerId: 'p1' }), rate('ruta', { providerId: 'p1', routeId: 'r' }), rate('a', { truckId: 'a', validTo: '2026-06-09' }), rate('a2', { truckId: 'a', validFrom: '2026-06-20' })];
  it('manda el propio; si no, el del proveedor; si no, el general', () => {
    const at = (id: string, p: string, day: string) => { const r = priceFor(truck(id, { providerId: p }), list, day); return r && [r.tariff.id, r.own]; };
    expect([at('a', 'p1', '2026-06-01'), at('a', 'p1', '2026-06-10'), at('a', 'p1', '2026-06-20'), at('b', 'p2', '2026-06-01'), at('b', 'p2', '2025-01-01')]).toEqual([['a', true], ['p', false], ['a2', true], ['g', false], null]);
    expect(priceWithoutOwn(truck('a'), list, '2026-06-01')?.tariff.id).toBe('p'); expect(nextPrice(truck('a'), list, '2026-06-10')?.id).toBe('a2');
  });
});
describe('avisos', () => {
  it('todos llevan ícono, también los que se agreguen después', () => { for (const [kind, sub] of [['INICIO'], ['PARADA'], ['LLEGADA'], ['FIN'], ['ALERTA', 'PERDIDA_GPS'], ['ALERTA', 'SIN_SINCRONIZAR'], ['REPORTE', 'AVERIA'], ['REPORTE', 'nuevo'], ['OTRO_NUEVO']]) expect(noticeIcon({ kind, sub } as never), kind).toBeTruthy(); });
});
describe('desplegables', () => {
  const list = [{ value: 'a', label: 'Camión' }, { value: 'b', label: 'Finanzas', old: true }];
  it('"ninguno" sale solo si se puede dejar vacío, y lo retirado solo si ya estaba puesto', () => {
    const v = (...a: Parameters<typeof listOptions>) => listOptions(...a).map((o) => o.value);
    expect([v(list, '', 'Ninguno', false), v(list, '', 'Elegí', true), v(list, 'b', undefined, false)]).toEqual([['', 'a'], ['a'], ['a', 'b']]);
    expect([findOptions(list, 'CAMION').length, findOptions(list, ' ').length, findOptions(list, 'zz').length]).toEqual([1, 2, 0]);
  });
  it('un campo que no corresponde no se exige ni se manda', () => {
    const fields: FieldDef[] = [{ key: 'role', label: 'Rol', type: 'select' }, { key: 'providerId', label: 'P', type: 'select', required: true, when: (v) => v['role'] === 'PROVEEDOR' }];
    expect(validate(fields, { role: 'ADMIN', providerId: '' }, null)).toEqual({}); expect(Object.keys(validate(fields, { role: 'PROVEEDOR', providerId: '' }, null))).toEqual(['providerId']);
    expect(buildBody(fields, { role: 'ADMIN', providerId: 'p1' }, null)).toEqual({ role: 'ADMIN' });
  });
});
