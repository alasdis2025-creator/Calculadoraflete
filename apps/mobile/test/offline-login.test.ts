import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { OfflineDoor } from '../src/domain/offline-login.ts';

const make = () => {
  const m = new Map<string, string>(), c = { now: 1_800_000_000_000, can: true };
  const door = new OfflineDoor<{ id: string }>({ now: () => c.now, salt: () => 'ab12', derive: async (p, s) => (c.can ? createHash('sha256').update(s + p).digest('hex') : null),
    vault: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { assert.match(k, /^[\w.-]+$/); m.set(k, v); }, del: async (k) => { m.delete(k); } } });
  return { m, c, door };
};
test('sin servidor entra con su contraseña, y con otra no', async () => {
  const { door, m } = make(); await door.enroll('José Ñu', 'clave-buena', { id: 'a' });
  assert.deepEqual(await door.enter(' josé ñu ', 'clave-buena'), { ok: true, user: { id: 'a' } }); assert.deepEqual(await door.enter('José Ñu', 'otra'), { ok: false, why: 'CLAVE' });
  assert.ok(![...m.values()].join().includes('clave-buena'));
});
test('la primera vez, pasado un mes, con la contraseña cambiada o sin cálculo hace falta conexión', async () => {
  const { door, c } = make(), never = { ok: false, why: 'NUNCA' }; assert.deepEqual(await door.enter('ana', 'x'), never);
  await door.enroll('ana', 'x', { id: 'a' }); await door.update('ana', { id: 'b' }); assert.deepEqual(await door.enter('ana', 'x'), { ok: true, user: { id: 'b' } });
  c.can = false; assert.deepEqual(await door.enter('ana', 'x'), never); c.can = true;
  c.now += 31 * 86_400_000; assert.deepEqual(await door.enter('ana', 'x'), never); c.now -= 31 * 86_400_000;
  await door.close('ana'); assert.deepEqual(await door.enter('ana', 'x'), never);
});
