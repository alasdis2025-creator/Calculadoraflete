// Quién entra al sistema y qué se tocó.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env;
before(async () => { e = await setup(); });
after(() => e.close());
const list = async (url: string) => (await e.ok('admin', 'GET', url)).items as any[];
const enter = (username: string, password: string) => e.call(null, 'POST', '/auth/login', { username, password }, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130' });

test('solo el administrador ve las conexiones y la auditoría', async () => {
  for (const u of ['oper', 'fin', 'chofer']) for (const p of ['/access', '/audit']) assert.equal((await e.call(u, 'GET', p)).status, 403);
});
test('cada entrada queda con su equipo, en línea mientras se usa y cerrada al salir', async () => {
  e.advance(600); const { token } = (await enter('oper', PASS)).body;
  const [s] = await list('/access'); assert.equal(s.userName, 'oper'); assert.equal(s.state, 'EN_LINEA'); assert.match(s.userAgent, /Windows/); assert.ok(s.ip);
  assert.ok(!JSON.stringify(s).includes(token) && !('tokenHash' in s));
  e.advance(180); assert.equal((await list('/access'))[0].state, 'ABIERTA');
  const as = { authorization: `Bearer ${token}` };
  await e.call(null, 'GET', '/auth/me', undefined, as); assert.equal((await list('/access'))[0].state, 'EN_LINEA', 'vuelve al usarlo');
  await e.call(null, 'POST', '/auth/logout', undefined, as);
  const [out] = await list('/access'); assert.equal(out.state, 'CERRADA'); assert.equal(Date.parse(out.leftAt), e.clock.t);
});
test('los intentos fallidos se ven sin guardar lo que se escribió', async () => {
  e.advance(60);
  await enter('mi-clave-secreta', 'x'); await enter('fin', 'mala');
  const bad = await list('/access?kind=FALLIDO'); assert.deepEqual(bad.map((x) => x.userName).toSorted(), ['fin', null].toSorted());
  assert.ok(!JSON.stringify(await e.db.query('select * from login_failures')).includes('secreta'));
  for (let i = 0; i < 5; i++) { e.advance(1); await enter('fin', 'mala'); }
  assert.equal((await list('/access?kind=FALLIDO'))[0].state, 'BLOQUEADO');
});
test('la auditoría se filtra y trae los nombres de lo que se tocó', async () => {
  await e.ok('admin', 'PATCH', `/providers/${e.prov.id}`, { contact: 'María' });
  const r = await e.ok('admin', 'GET', '/audit?q=mar%C3%ADa'); assert.equal(r.items.length, 1); assert.equal(r.items[0].userName, 'admin'); assert.equal(r.names[e.prov.id], 'Transporte Uno SA');
  assert.equal((await list(`/audit?userId=${e.users['oper']}`)).length, 0);
  assert.equal((await list('/audit?from=2020-01-01&to=2020-01-02')).length, 0);
  assert.ok((await list('/audit?entity=trucks')).every((x) => x.entity === 'trucks'));
  assert.equal((await list('/audit?q=%25')).length, 0, 'el comodín se busca como texto');
});
