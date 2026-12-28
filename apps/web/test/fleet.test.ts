import { describe, expect, it } from 'vitest';
import { byProvider, matches, sizeFor, sizeOf, withSizes, percents } from '../src/lib/fleet.ts';
import { styleFor } from '../src/lib/mapview.ts';
import { isNight } from '../src/lib/sun.ts';
import type { LiveTruck } from '../src/lib/types.ts';

const truck = (p: Partial<LiveTruck>): LiveTruck => ({ truckId: 'a', plate: 'AAA111', providerId: 'p1', providerName: 'Norte', driverName: null, tripId: 't', tripCode: null, originName: null, destinationName: null, lat: null, lon: null, headingDeg: null, speedMps: null, accuracyM: null, batteryPct: null, distanceM: 0, startedAt: null, gpsTime: null, lastContact: null, pendingCount: 0, gpsState: 'OK', linkState: 'EN_LINEA', stopped: false, ...p });

describe('tarjeta de la flota', () => {
  it('cuenta los camiones en viaje de cada proveedor', () => {
    expect(byProvider([truck({}), truck({ tripId: null }), truck({ providerId: 'p2', providerName: 'Sur', tripId: null })])).toEqual([{ id: 'p1', name: 'Norte', active: 1, total: 2 }, { id: 'p2', name: 'Sur', active: 0, total: 1 }]);
    expect(byProvider([])).toEqual([]);
  });
  it('un camión sin viaje no figura como falla ni como detenido', () => {
    const idle = truck({ tripId: null, linkState: 'SIN_CONEXION', gpsState: 'SIN_SENAL', stopped: true });
    expect(matches(idle, 'TODOS')).toBe(true);
    for (const f of ['EN_VIAJE', 'DETENIDO', 'SIN_CONEXION', 'SIN_SENAL_GPS'] as const) expect(matches(idle, f)).toBe(false);
    expect(matches(truck({ stopped: true }), 'DETENIDO')).toBe(true);
  });
});

describe('tamaño del camión', () => {
  it('sin elegir sale del tipo de vehículo, y si la API no lo informa es grande', () => { expect(['CAMIONETA', 'FURGON', 'CAMION_LIVIANO', 'CAMION_PESADO', ''].map(sizeFor)).toEqual(['CHICO', 'CHICO', 'CHICO', 'GRANDE', 'GRANDE']); expect(sizeOf(truck({}))).toBe('GRANDE'); });
  it('mientras se guarda se ve el último elegido; al terminar o fallar vale el del servidor', () => {
    const list = [truck({ size: 'GRANDE' }), truck({ truckId: 'b', size: 'GRANDE' })];
    expect(withSizes(list, [{ id: 'a', size: 'GRANDE' }, { id: 'a', size: 'CHICO' }]).map(sizeOf)).toEqual(['CHICO', 'GRANDE']);
    expect(withSizes(list, [])).toBe(list);
  });
});

describe('estilo del mapa', () => {
  it('automático: oscuro desde que se pone el sol en Paraguay hasta que sale', () => {
    // Hora de Paraguay (UTC-3 todo el año). En diciembre anochece cerca de las 19:40; en junio, cerca de las 18:10.
    const at = (s: string) => isNight(Date.parse(`${s}:00-03:00`));
    expect(['2026-12-28T05:30', '2026-12-28T06:30', '2026-12-28T19:15', '2026-12-28T20:15'].map(at)).toEqual([true, false, false, true]);
    expect(['2026-06-21T07:10', '2026-06-21T08:00', '2026-06-21T17:45', '2026-06-21T18:40'].map(at)).toEqual([true, false, false, true]);
    expect([true, false].map((n) => styleFor('auto', n, () => true))).toEqual(['oscuro', 'estandar']);
  });
  it('porcentajes que siempre suman 100', () => { expect(percents([2, 1, 0, 1, 3])).toEqual([29, 14, 0, 14, 43]); expect(percents([1, 1, 1])).toEqual([34, 33, 33]); expect(percents([0, 0])).toEqual([0, 0]); });
  it('lo elegido a mano manda, y lo que falta cae en el claro', () => { expect(styleFor('navegacion', true, () => true)).toBe('navegacion'); expect(styleFor('auto', true, (id) => id !== 'oscuro')).toBe('estandar'); });
});
