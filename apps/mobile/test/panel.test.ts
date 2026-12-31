import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOffice, MIN_VIEWER, panelOpen, panelProblem, readSessionText } from '../src/domain/panel.ts';

test('solo el conductor usa las pantallas del conductor', () => {
  assert.equal(isOffice({ role: 'CONDUCTOR' }), false);
  for (const role of ['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR']) assert.equal(isOffice({ role }), true);
});
test('un teléfono que no puede dibujar el panel lo dice al entrar', () => {
  assert.equal(panelProblem(MIN_VIEWER), null);
  assert.equal(panelProblem(80)?.code, 'VISOR_VIEJO');
  assert.equal(panelProblem(null)?.code, 'SIN_PANEL');
});
test('vencida o sin sesión se vuelve al ingreso; sin servidor se entra igual', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  assert.equal(panelOpen(null, now), false);
  assert.equal(panelOpen({ token: 't', expiresAt: '2026-12-31T13:00:00Z' }, now), true);
  assert.equal(panelOpen({ token: 't', expiresAt: '2026-12-31T11:00:00Z' }, now), false);
  assert.equal(panelOpen({ token: null, expiresAt: '' }, now), false);
  assert.equal(panelOpen({ token: null, offline: true, expiresAt: '' }, now), true);
});
test('un texto que no es una sesión no la cambia', () => {
  assert.equal(readSessionText('x'), null); assert.equal(readSessionText('{"token":1}'), null);
  assert.ok(readSessionText('{"token":"a","expiresAt":"","user":{"id":"1","role":"ADMIN"}}'));
});
