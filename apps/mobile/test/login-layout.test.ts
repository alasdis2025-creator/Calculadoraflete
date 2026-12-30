import test from 'node:test';
import assert from 'node:assert/strict';
import { loginLayout } from '../src/domain/login-layout.ts';

const PHONES: [string, number, number, number, number][] = [['Android chico', 360, 640, 24, 48], ['Samsung', 384, 832, 32, 24], ['iPhone SE', 375, 667, 20, 0], ['iPhone 15', 393, 852, 59, 34], ['iPhone Pro Max', 430, 932, 59, 34], ['plegable', 673, 841, 30, 24]];
test('el mapa del ingreso entra con los campos en cada teléfono', () => {
  for (const [name, width, height, top, bottom] of PHONES) {
    const m = loginLayout({ width, height, top, bottom, typing: false });
    if (m) { assert.ok(m.width <= width, name); assert.ok(m.height + 400 + top + bottom <= height, name); }
    assert.equal(loginLayout({ width, height, top, bottom, typing: true }), null, name);
  }
  assert.ok(loginLayout({ width: 393, height: 852, top: 59, bottom: 34, typing: false }));
  assert.equal(loginLayout({ width: 320, height: 480, top: 20, bottom: 0, typing: false }), null);
});
