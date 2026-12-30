import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapTarget } from '@alas/core/links';
import { destinationOf } from '../src/domain/destination.ts';

const boot = { places: [{ id: 'p1', lat: -25.5, lon: -54.6 }], plannedTrips: [{ id: 'plan', destinationLat: -27.3, destinationLon: -55.8 }], activeTrip: null };
const trip = (payload: object, id = 'v1') => ({ id, destination: 'Encarnación', payload: JSON.stringify(payload) });
test('destino: lugar elegido, viaje programado, viaje retomado o solo texto', () => {
  assert.deepEqual(destinationOf(trip({ destinationPlaceId: 'p1' }), boot), { lat: -25.5, lon: -54.6 });
  assert.deepEqual(destinationOf(trip({ plannedTripId: 'plan' }), boot), { lat: -27.3, lon: -55.8 });
  assert.deepEqual(destinationOf(trip({}, 'x'), { ...boot, activeTrip: { id: 'x', destinationLat: 1, destinationLon: 2 } }), { lat: 1, lon: 2 });
  assert.deepEqual(destinationOf(trip({ destinationLat: -25.4, destinationLon: -57.1 }), null), { lat: -25.4, lon: -57.1 }, 'buscado o marcado: sirve sin señal');
  assert.equal(destinationOf(trip({ plannedTripId: 'plan' }), null), 'Encarnación, Paraguay');
  assert.equal(destinationOf({ id: 'v', destination: null, payload: '{}' }, boot), null);
});
test('el destino elegido ya en viaje manda sobre el de la salida', () => {
  const t = trip({ destinationPlaceId: 'p1' });
  assert.deepEqual(destinationOf(t, boot, { placeId: null, text: 'Portón 2', lat: -25.51, lon: -54.61 }), { lat: -25.51, lon: -54.61 });
  assert.deepEqual(destinationOf(t, boot, { placeId: 'p1', text: 'x', lat: null, lon: null }), { lat: -25.5, lon: -54.6 });
  assert.deepEqual(destinationOf({ ...t, destination: 'Solo escrito' }, boot, { placeId: null, text: 'Solo escrito', lat: null, lon: null }), mapTarget(null, null, 'Solo escrito'));
});
