import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldAsk } from '../src/domain/city.ts';
import { nameById, plateText, truckNote, truckTitle } from '../src/domain/truck.ts';

const k = { id: 'a', plate: 'AADK383', brand: 'Mercedes', model: 'BG MOVIL 33' };
test('el camión se nombra por su descripción; sin ella, por la chapa', () => {
  assert.equal(truckTitle(k), 'BG MOVIL 33');
  assert.equal(truckTitle({ plate: 'AADK383', truckName: 'BG MOVIL 33' }), 'BG MOVIL 33');
  assert.equal(truckTitle({ plate: 'AADK383', model: ' ' }), 'AADK383');
});
test('un viaje guardado busca el nombre; si el camión ya no está, queda la chapa', () => {
  assert.equal(nameById([k], 'a', 'AADK383'), 'BG MOVIL 33');
  assert.equal(nameById([k], 'b', 'XXX111'), 'XXX111');
  assert.equal(nameById(undefined, 'a', 'AADK383'), 'AADK383');
});
test('la chapa no se repite debajo', () => { assert.equal(truckNote(k), 'AADK383 · Mercedes'); assert.equal(truckNote({ plate: 'X1', model: null, brand: 'Kia' }), 'Kia'); assert.equal(truckNote({ plate: 'X1' }), ''); assert.equal(plateText('SINCHAPA30'), 'Sin chapa'); assert.equal(truckNote({ plate: 'SINCHAPA33', model: 'CL SEMI' }), 'Sin chapa'); });

test('la ciudad se vuelve a pedir al moverse 1 km y no antes de un minuto', () => {
  const last = { lat: -25.3, lon: -57.5, at: 0 };
  assert.equal(shouldAsk(null, -25.3, -57.5, 0), true);
  assert.equal(shouldAsk(last, -25.35, -57.5, 30_000), false);
  assert.equal(shouldAsk(last, -25.301, -57.5, 90_000), false);
  assert.equal(shouldAsk(last, -25.32, -57.5, 90_000), true);
});
