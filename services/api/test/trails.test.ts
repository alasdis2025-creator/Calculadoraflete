import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { batch, drive, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env;
before(async () => { e = await setup(); });
after(() => e.close());

test('recorrido en vivo: el hueco sin señal corta la línea y no se dibuja', async () => {
  const s = start(e.a, e.clock.t), base = { tripId: s.id, truckId: e.a.truck.id };
  const one = drive({ ...base, startMs: e.clock.t, km: 5 }), t2 = Date.parse(one.at(-1)!.deviceTime) + 1_200_000;
  const two = drive({ ...base, startMs: t2, km: 5, lon0: -57.25, seq0: one.length + 1 });
  e.clock.t = Date.parse(two.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [...one, ...two] }));
  await e.processDirty();
  const { items } = await e.ok('admin', 'GET', '/live/tracks');
  assert.equal(items.length, 1);
  assert.equal(items[0].tripId, s.id);
  assert.equal(items[0].lines.length, 2);
  const [a, b] = items[0].lines;
  assert.ok(a.at(-1)[0] < -57.44 && b[0][0] >= -57.25001, 'ninguna línea cruza el hueco');
  assert.ok(a.length + b.length < 10, 'un tramo recto se simplifica');
  assert.deepEqual((await e.ok('admin', 'GET', '/live/tracks')).items, items);
});

test('tamaño del camión: sale del tipo, se puede elegir y lo cambia solo un administrador', async () => {
  const id = e.a.truck.id, size = async () => (await e.ok('admin', 'GET', '/live')).items.find((t: any) => t.truckId === id).size;
  const other = await size() === 'GRANDE' ? 'CHICO' : 'GRANDE';
  const t = await e.ok('admin', 'PATCH', `/trucks/${id}`, { size: other });
  assert.equal(t.size, other);
  assert.equal(await size(), other);
  await e.ok('admin', 'PATCH', `/trucks/${id}`, { size: 'ABIERTO' });
  assert.equal(await size(), 'ABIERTO');
  assert.equal((await e.call('chofer', 'PATCH', `/trucks/${id}`, { size: 'CHICO' })).status, 403);
  assert.equal((await e.call('admin', 'PATCH', `/trucks/${id}`, { size: 'ENORME' })).status, 400);
  assert.equal((await e.call('chofer', 'GET', '/live/tracks')).status, 403);
});
