import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reachOf, readConfig, shouldRestart } from '../src/tunnel.ts';

test('lee la dirección y por dónde preguntar', () => {
  assert.deepEqual(readConfig('tunnel: x\nmetrics: 127.0.0.1:20240\ningress:\n  - hostname: fleet.example.com\n    service: http://127.0.0.1:4200\n  - service: http_status:404\n'), { address: 'fleet.example.com', metrics: '127.0.0.1:20240' });
  assert.deepEqual(readConfig('tunnel: x'), { address: null, metrics: null });
});
test('se reinicia solo si hay internet y no volvió sola', () => {
  const bad = { connections: 0, missed: 4, internet: true, upMs: 300_000 };
  assert.equal(shouldRestart(bad), true);
  for (const x of [{ connections: 2 }, { missed: 3 }, { internet: false }, { upMs: 60_000 }]) assert.equal(shouldRestart({ ...bad, ...x }), false);
});
test('distingue un bloqueo de esta red de una caída', () => {
  assert.equal(reachOf(200, undefined), 'OK'); assert.equal(reachOf(403, undefined), 'FILTRADO'); assert.equal(reachOf(null, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'), 'FILTRADO'); assert.equal(reachOf(530, undefined), 'NO'); assert.equal(reachOf(null, 'ENOTFOUND'), 'NO');
});
