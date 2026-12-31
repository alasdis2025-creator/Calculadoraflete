// Vista previa: el administrador mira como otra cuenta, sin su clave y sin poder tocar nada.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, uno: string;
before(async () => { e = await setup(); uno = (await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Transporte Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS })).id; });
after(() => e.close());
const open = async (id: string) => (await e.ok('admin', 'POST', `/users/${id}/preview`)) as { token: string; expiresAt: string; user: any };
const as = (token: string, method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${token}` });
const access = async () => (await e.ok('admin', 'GET', '/access')).items as any[];

test('solo el administrador la abre, y no como otro administrador', async () => {
  for (const u of ['oper', 'fin', 'chofer']) assert.equal((await e.call(u, 'POST', `/users/${uno}/preview`)).status, 403);
  assert.equal((await e.call('admin', 'POST', `/users/${e.users['admin2']}/preview`)).status, 403);
  assert.equal((await e.call('admin', 'POST', '/users/00000000-0000-4000-8000-000000000000/preview')).status, 404);
});
test('ve lo mismo que esa cuenta y nada más', async () => {
  const p = await open(uno); assert.equal(p.user.role, 'PROVEEDOR');
  const live = await as(p.token, 'GET', '/live'); assert.equal(live.status, 200);
  assert.deepEqual(live.body.items.map((t: any) => t.plate), ['AAA111'], 'solo sus camiones');
  assert.equal((await as(p.token, 'GET', '/users')).status, 403);
});
test('como conductor ve sus camiones, y no puede iniciar ni enviar nada', async () => {
  const p = await open(e.users['chofer']!); assert.equal(p.user.role, 'CONDUCTOR');
  const b = await as(p.token, 'GET', '/driver/bootstrap'); assert.equal(b.status, 200); assert.ok(b.body.trucks.length > 0);
  for (const [u, x] of [['/sync', {}], ['/auth/privacy-accept', {}], ['/geo/match', { points: [] }]] as const) assert.equal((await as(p.token, 'POST', u, x)).body.error.code, 'SOLO_LECTURA', u);
  assert.equal((await e.call('chofer', 'GET', '/driver/bootstrap')).status, 200, 'su propia sesión sigue abierta');
});
test('no puede cambiar nada, tampoco la vista de administrador', async () => {
  const p = await open(uno), a = await open(e.users['admin']!), n = async () => (await e.db.query('select (select count(*) from trips)::int as t, (select count(*) from messages)::int as m, (select count(*) from message_reads)::int as r, (select count(*) from push_subscriptions)::int as s, (select count(*) from providers)::int as p'))[0];
  const was = await n();
  for (const [t, m, u, b] of [[p.token, 'POST', '/trips/start', { truckId: e.a.truck.id, driverId: e.a.driver.id }], [p.token, 'POST', `/chats/${e.prov.id}/messages`, { id: crypto.randomUUID(), kind: 'TEXTO', body: 'hola' }], [p.token, 'POST', `/chats/${e.prov.id}/read`, { seq: 9 }],
    [p.token, 'POST', '/push/subscribe', {}], [p.token, 'POST', '/auth/privacy-accept', {}], [a.token, 'POST', '/providers', { legalName: 'Nuevo SA', ruc: '80000009-9' }], [a.token, 'PATCH', `/providers/${e.prov.id}`, { contact: 'X' }], [a.token, 'PUT', '/settings/map', {}], [a.token, 'POST', `/users/${uno}/preview`, {}]] as const) {
    const r = await as(t, m, u, b); assert.equal(r.status, 403, `${m} ${u}`); assert.equal(r.body.error.code, 'SOLO_LECTURA');
  }
  assert.deepEqual(await n(), was);
});
test('no figura como entrada ni como conectado, y queda en la auditoría a nombre de quien miró', async () => {
  const before = (await access()).length, p = await open(uno);
  await as(p.token, 'GET', '/live'); assert.equal((await as(p.token, 'POST', '/reports/made', { tripIds: [crypto.randomUUID()] })).status, 403, 'mirando no se saca un reporte ajeno');
  assert.equal((await access()).length, before);
  const log = (await e.ok('admin', 'GET', '/audit')).items as any[];
  const seen = log.find((x) => x.action === 'VER_COMO'); assert.equal(seen.userName, 'admin'); assert.equal(seen.entityId, uno);
  assert.ok(!JSON.stringify(log).includes(p.token));
});
test('vence a la media hora y se corta al cerrarla, al salir o si cambia la cuenta', async () => {
  const st = async (t: string) => (await as(t, 'GET', '/auth/me')).status;
  const a = await open(uno); e.advance(29 * 60); assert.equal(await st(a.token), 200); e.advance(61); assert.equal(await st(a.token), 401);
  const b = await open(uno), c = await open(uno); assert.equal((await as(b.token, 'POST', '/auth/logout')).status, 200); assert.equal(await st(b.token), 401); assert.equal(await st(c.token), 200, 'cerrar una no cierra las demás');
  const self = await open(e.users['admin']!); await as(self.token, 'POST', '/auth/logout'); assert.equal((await e.call('admin', 'GET', '/auth/me')).status, 200, 'cerrar la vista no saca al administrador');
  await e.ok('admin', 'PATCH', `/users/${uno}`, { active: false }); assert.equal(await st(c.token), 401);
  await e.ok('admin', 'PATCH', `/users/${uno}`, { active: true });
  const two = (await e.call(null, 'POST', '/auth/login', { username: 'admin2', password: PASS })).body.token;
  const d = (await as(two, 'POST', `/users/${uno}/preview`)).body; assert.equal(await st(d.token), 200);
  await as(two, 'POST', '/auth/logout'); assert.equal(await st(d.token), 401, 'al salir se cierran sus vistas');
  const f = await open(uno); await e.db.query(`update users set role = 'OPERADOR' where username = 'admin'`); assert.equal(await st(f.token), 401, 'dejó de ser administrador');
  await e.db.query(`update users set role = 'ADMIN' where username = 'admin'`);
});
