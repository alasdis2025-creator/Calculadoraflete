import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setup, type Env } from './helpers.ts';

let e: Env; before(async () => { e = await setup(); }); after(() => e.close());
const send = (key: string, body: object, as = 'admin', url = '/providers') => e.call(as, 'POST', url, body, { 'idempotency-key': key });
const count = async (ruc: string) => (await e.db.query('select count(*)::int as n from providers where ruc = $1', [ruc]))[0]!.n;

test('el mismo envío repetido se aplica una vez', async () => {
  const key = randomUUID(), body = { legalName: 'Sin Señal SA', ruc: '80000009-9' };
  assert.equal((await send(key, body)).status, 201);
  const again = await send(key, body); assert.equal(again.status, 200); assert.deepEqual(again.body, { ok: true, repeated: true });
  assert.equal(await count(body.ruc), 1);
  assert.equal((await e.db.query(`select count(*)::int as n from audit_log where entity = 'providers' and after::text like '%80000009-9%'`))[0]!.n, 1);
});
test('dos iguales al mismo tiempo: entra uno solo', async () => {
  const p = { name: 'Depósito doble', kind: 'CLIENTE', lat: -25.3, lon: -57.5 }, key = randomUUID();
  const all = await Promise.all([1, 2, 3].map(() => send(key, p, 'admin', '/places')));
  assert.equal((await e.db.query(`select count(*)::int as n from places where name = $1`, [p.name]))[0]!.n, 1);
  assert.ok(all.some((r) => r.status === 201)); assert.ok(all.every((r) => [200, 201, 503].includes(r.status)));
});
test('un rechazo no gasta la clave', async () => {
  const key = randomUUID(); assert.equal((await send(key, { legalName: '' })).status, 400);
  assert.equal((await send(key, { legalName: 'Ahora sí SA', ruc: '80000010-1' })).status, 201);
});
test('si quedó por la mitad, pide revisar en vez de repetir', async () => {
  const key = randomUUID(), body = { legalName: 'Mitad SA', ruc: '80000011-1' };
  await e.db.query('insert into request_keys(user_id, key, route, created_at) values ($1,$2,$3,$4)', [e.users.admin, key, 'POST /v1/providers', new Date(e.clock.t)]);
  assert.equal((await send(key, body)).status, 503);
  e.advance(120); const r = await send(key, body); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'REVISAR'); assert.equal(await count(body.ruc), 0);
});
test('la clave es de cada persona y de un solo pedido', async () => {
  const key = randomUUID(); assert.equal((await send(key, { legalName: 'Clave SA', ruc: '80000012-1' })).status, 201);
  assert.equal((await send(key, { legalName: 'Otra SA', ruc: '80000013-1' }, 'admin2')).status, 201);
  assert.equal((await send(key, { name: 'x' }, 'admin', '/places')).status, 400);
  assert.equal((await send('no-es-clave', { legalName: 'Z', ruc: '1' })).status, 400);
  assert.equal((await e.call(null, 'POST', '/providers', {}, { 'idempotency-key': key })).status, 401);
});
