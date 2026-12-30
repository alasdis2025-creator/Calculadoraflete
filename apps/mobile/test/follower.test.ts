import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Follower } from '../src/domain/follower.ts';

const K = 0.00994; // 1 km hacia el este
const PATH = { distanceM: 2000, durationS: 200, line: [[-57.6, -25.3], [-57.6 + K, -25.3], [-57.6 + 2 * K, -25.3]] as [number, number][] };
const at = (km: number, offM = 0) => ({ lat: -25.3 - offM / 111_195, lon: -57.6 + K * km, accuracyM: 8 });

test('pide uno al salir, no lo repite mientras espera y reintenta si no hubo respuesta', () => {
  const f = new Follower('v1'); assert.equal(f.view(), null);
  assert.equal(f.step(at(0), 0), true); f.asking(0);
  assert.equal(f.step(at(0), 40_000), false, 'ya hay un pedido en camino');
  f.failed(); assert.equal(f.step(at(0), 10_000), false); assert.equal(f.step(at(0), 30_000), true);
});
test('avanza, cuenta lo que falta y se apaga al llegar', () => {
  const f = new Follower('v1'); f.asking(0); assert.ok(f.answered({ ready: true, path: PATH }));
  assert.equal(f.step(at(0.5), 1), false); const v = f.view()!;
  assert.ok(Math.abs(v.leftM - 1500) < 5 && Math.abs(v.leftS - 150) < 1); assert.equal(f.view(), v, 'sin cambios es el mismo objeto');
  assert.ok(Math.abs(v.line[0]![0] - (-57.6 + K / 2)) < 1e-6);
  f.step(at(1), 2); assert.equal(f.view()!.key, v.key, 'avanzar no lo vuelve a dibujar'); assert.notEqual(f.view(), v);
  f.step(at(1.98), 3); assert.equal(f.view(), null);
});
test('recalcula solo si se desvió de verdad: dos posiciones seguidas', () => {
  const f = new Follower('v1'); f.asking(0); f.answered({ ready: true, path: PATH }); const key = f.view()!.key;
  assert.equal(f.step(at(0.5, 200), 60_000), false); assert.equal(f.step(at(0.6), 61_000), false); assert.equal(f.step(at(0.7, 200), 62_000), false);
  assert.equal(f.step(at(0.8, 220), 63_000), true); f.asking(63_000); f.answered({ ready: true, path: PATH }); assert.notEqual(f.view()!.key, key);
  assert.equal(f.step({ ...at(0.5, 90), accuracyM: 60 }, 99_000), false, 'con señal floja, 90 m no es un desvío');
});
test('sin camino o sin calles no dibuja nada; lo guardado sigue sin señal desde donde iba', () => {
  const none = new Follower('v'); none.asking(0); assert.equal(none.answered({ ready: false, path: null }), false); assert.equal(none.wants(1e9), false); assert.equal(none.view(), null);
  const lost = new Follower('v'); lost.asking(0); lost.answered({ ready: true, path: null }); assert.equal(lost.view(), null); assert.equal(lost.wants(30_000), false); assert.equal(lost.wants(300_000), true, 'puede acercarse a una calle');
  const back = new Follower('v', { path: PATH, m: 1000 }); assert.ok(Math.abs(back.view()!.leftM - 1000) < 1); assert.equal(back.step(at(1.1), 0), false);
});
