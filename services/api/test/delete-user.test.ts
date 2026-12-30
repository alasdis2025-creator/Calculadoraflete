// Borrar un usuario: deja de existir para entrar, pero lo que hizo sigue a su nombre.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { batch, PASS, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env;
before(async () => { e = await setup(); });
after(() => e.close());
const make = async (username: string, over: object = {}) => (await e.ok('admin', 'POST', '/users', { username, fullName: `Persona ${username}`, role: 'OPERADOR', password: PASS, ...over })).id as string;
const login = (username: string) => e.call(null, 'POST', '/auth/login', { username, password: PASS });
const list = async () => (await e.ok('admin', 'GET', '/users')).items as any[];
const code = async (id: string, who = 'admin') => { const r = await e.call(who, 'DELETE', `/users/${id}`); return [r.status, r.body?.error?.code]; };

test('solo el administrador, y nunca a sí mismo', async () => {
  const id = await make('ana');
  for (const u of ['oper', 'fin', 'chofer']) assert.equal((await e.call(u, 'DELETE', `/users/${id}`)).status, 403);
  assert.deepEqual(await code(e.users['admin']!), [409, 'PROPIO_USUARIO']);
  assert.equal((await e.call('admin', 'DELETE', '/users/00000000-0000-4000-8000-000000000000')).status, 404);
  assert.ok((await list()).some((u) => u.id === id));
});
test('sale de la lista, se le cierra la sesión y no vuelve a entrar', async () => {
  const id = await make('beto'), { token } = (await login('beto')).body, as = { authorization: `Bearer ${token}` };
  assert.equal((await e.call(null, 'GET', '/auth/me', undefined, as)).status, 200);
  await e.ok('admin', 'DELETE', `/users/${id}`);
  assert.equal((await e.call(null, 'GET', '/auth/me', undefined, as)).status, 401);
  assert.equal((await login('beto')).status, 401);
  assert.ok(!(await list()).some((u) => u.id === id));
  assert.equal((await e.call('admin', 'PATCH', `/users/${id}`, { active: true })).status, 404, 'no se lo revive editándolo');
  assert.equal((await e.call('admin', 'POST', `/users/${id}/preview`)).status, 404);
  assert.deepEqual((await code(id))[0], 404);
});
test('su nombre de usuario queda libre', async () => {
  const id = await make('beto'); assert.equal((await login('beto')).body.user.id, id);
  await e.ok('admin', 'DELETE', `/users/${id}`); await make('beto');
  assert.equal((await login('beto')).status, 200);
});
test('el historial conserva quién fue', async () => {
  const id = await make('caro', { role: 'ADMIN' }), { token } = (await login('caro')).body;
  await e.call(null, 'POST', '/providers', { legalName: 'Hecho por Caro', ruc: '80000033-3' }, { authorization: `Bearer ${token}` });
  await e.ok('admin', 'DELETE', `/users/${id}`);
  const log = (await e.ok('admin', 'GET', '/audit')).items as any[];
  assert.equal(log.find((x) => x.entity === 'providers' && x.userId === id).userName, 'Persona caro');
  const gone = log.find((x) => x.action === 'BORRAR' && x.entityId === id); assert.equal(gone.userName, 'admin'); assert.equal(gone.before.fullName, 'Persona caro');
  assert.doesNotMatch(JSON.stringify(log), /scrypt/);
  assert.ok(((await e.ok('admin', 'GET', '/access')).items as any[]).some((x) => x.userId === id && x.userName === 'Persona caro'));
});
test('un conductor queda como ficha, sin cuenta, y se le puede dar otra', async () => {
  const id = await make('dani', { role: 'CONDUCTOR', providerId: e.prov.id }), file = async () => ((await e.ok('admin', 'GET', '/drivers')).items as any[]).find((d) => d.fullName === 'Persona dani');
  assert.equal((await file()).userId, id);
  await e.ok('admin', 'DELETE', `/users/${id}`);
  const d = await file(); assert.equal(d.userId, null); assert.equal(d.active, true);
  const next = await make('dani', { role: 'CONDUCTOR', providerId: e.prov.id }); assert.equal((await file()).userId, next); assert.equal((await file()).id, d.id);
});
test('con un viaje en curso no se borra: su teléfono perdería los puntos que le falten enviar', async () => {
  const s = start(e.a, e.clock.t);
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  assert.deepEqual(await code(e.users['chofer']!), [409, 'VIAJE_EN_CURSO']);
  assert.equal((await e.call('chofer', 'GET', '/auth/me')).status, 200);
  await e.db.query('update trips set demo = true'); assert.equal((await code(e.users['chofer']!))[0], 200, 'los de prueba no cuentan');
});
