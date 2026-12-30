import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNKNOWN_PHONE } from '../src/domain/recorder.ts';
import type { PhoneState } from '../src/domain/recorder.ts';
import { gateText, goodFix, phoneGate } from '../src/domain/start-gate.ts';

const GOOD: PhoneState = { permission: 'SIEMPRE', servicesOn: true, online: true, batteryPct: 80, charging: false, precise: true, notif: true, saver: false };
test('sin GPS, sin permiso o sin ubicación precisa no arranca', () => {
  assert.equal(phoneGate({ ...GOOD, servicesOn: false }), 'GPS');
  assert.equal(phoneGate({ ...GOOD, permission: 'NEGADO', servicesOn: false }), 'GPS', 'iPhone informa el permiso como negado con el GPS apagado');
  assert.equal(phoneGate({ ...GOOD, precise: false }), 'PRECISION');
  assert.equal(phoneGate({ ...GOOD, permission: 'EN_USO', servicesOn: false }), 'GPS');
});
test('las advertencias no frenan', () => {
  assert.equal(phoneGate(GOOD), null); assert.equal(phoneGate(UNKNOWN_PHONE), null);
  assert.equal(phoneGate({ ...GOOD, permission: 'EN_USO' }), null);
  assert.equal(phoneGate({ ...GOOD, online: false, notif: false, saver: true }), null);
});
test('una posición con más de 200 m de error no marca la salida', () => {
  assert.ok(goodFix(12)); assert.ok(goodFix(200)); assert.ok(goodFix(null)); assert.ok(!goodFix(201));
});
test('en iPhone dice dónde tocar', () => {
  assert.match(gateText('GPS', true).how!, /Privacidad → Localización/); assert.equal(gateText('GPS', false).how, null);
});
