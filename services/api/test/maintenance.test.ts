import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullTrip, PASS, setup } from './helpers.ts';

const wait = async (e: Awaited<ReturnType<typeof setup>>) => { for (let i = 0; i < 600; i++) { const s = await e.ok('admin', 'GET', '/data'); if (s.state !== 'CARGANDO') return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('no terminó'); };
const del = (scope: string, over = {}) => ({ scope, confirm: 'BORRAR', password: PASS, ...over });

test('apagado: no se carga ni se borra nada', async () => {
  const e = await setup();
  assert.equal((await e.ok('admin', 'GET', '/data')).enabled, false);
  assert.equal((await e.call('admin', 'POST', '/data/demo')).status, 403);
  assert.equal((await e.call('admin', 'POST', '/data/wipe', del('TODO'))).body.error.code, 'APAGADO');
  await e.close();
});

test('borrar pide administrador, la palabra y la contraseña', async () => {
  const e = await setup(null, { demoTools: true });
  for (const who of ['oper', 'fin', 'chofer']) for (const [m, u] of [['GET', '/data'], ['POST', '/data/demo'], ['POST', '/data/wipe']]) assert.equal((await e.call(who, m!, u!, m === 'GET' ? undefined : del('TODO'))).status, 403);
  assert.equal((await e.call('admin', 'POST', '/data/wipe', del('TODO', { confirm: 'borrar' }))).status, 400);
  const bad = await e.call('admin', 'POST', '/data/wipe', del('TODO', { password: 'otra-clave-123' }));
  assert.deepEqual([bad.status, bad.body.error.code], [403, 'CLAVE']);
  assert.equal((await e.call('admin', 'POST', '/data/demo')).body.error.code, 'CON_DATOS');
  assert.equal((await e.db.query('select count(*)::int as n from trucks'))[0]!.n, 2);
  await e.close();
});

test('borrar el historial: se van viajes y pagos aunque estén pagados; quedan los maestros', async () => {
  const e = await setup(null, { demoTools: true }), day = '2026-06-10';
  await e.ok('admin', 'POST', '/tariffs', { pricePerKm: '1000', currency: 'PYG', validFrom: '2026-01-01' });
  const t = await fullTrip(e); await e.ok('admin', 'POST', `/trips/${t.id}/approve`);
  const s = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov.id, from: day, to: day, currency: 'PYG' });
  await e.ok('admin', 'POST', `/settlements/${s.id}/approve`); await e.ok('fin', 'POST', `/settlements/${s.id}/pay`, { paidOn: day, method: 'Transferencia', reference: 'X-1' });
  // El candado normal sigue puesto.
  await assert.rejects(e.db.query('delete from payments'), /INMUTABLE/);
  const out = await e.ok('admin', 'POST', '/data/wipe', del('HISTORIAL'));
  assert.deepEqual([out.state, out.counts.trips, out.counts.settlements, out.counts.trucks, out.counts.providers], ['CON_DATOS', 0, 0, 2, 2]);
  const log = await e.db.query('select action from audit_log'); assert.deepEqual(log.map((r) => r.action), ['BORRAR_DATOS']);
  // Se puede trabajar enseguida, y la numeración arranca de nuevo.
  assert.equal((await fullTrip(e, { odo0: 5000 })).trip.code, 'VJ-000001');
  await assert.rejects(e.db.query('delete from audit_log'), /INMUTABLE/);
  await e.close();
});

test('demo completa: borrar todo, cargar, mover los camiones y volver a empezar', { timeout: 180_000 }, async () => {
  const e = await setup(null, { demoTools: true }); e.clock.t = Date.now(); await e.relogin();
  const zero = await e.ok('admin', 'POST', '/data/wipe', del('TODO'));
  assert.deepEqual([zero.state, zero.counts.trucks], ['VACIA', 0]);
  assert.deepEqual((await e.db.query('select username from users order by 1')).map((r) => r.username), ['admin', 'admin2']);
  assert.equal((await e.call('oper', 'GET', '/live')).status, 401);

  assert.equal((await e.call('admin', 'POST', '/data/demo')).status, 202);
  assert.equal((await e.call('admin', 'POST', '/data/wipe', del('TODO'))).body.error.code, 'CARGANDO');
  const demo = await wait(e);
  assert.deepEqual([demo.state, demo.error, demo.counts.trucks, demo.counts.providers, demo.counts.trips, demo.counts.settlements], ['DEMO', null, 7, 3, 13, 1]);
  // Las cuentas de la demo no abren con la clave publicada en el repositorio.
  assert.equal((await e.call(null, 'POST', '/auth/login', { username: 'demo.operador', password: 'demo-alas-2026' })).status, 401);
  assert.equal((await e.db.query(`select active from users where username = 'demo.admin'`))[0]!.active, false);

  // Sin nadie mirando no avanza; con el panel abierto, sí.
  const pts = async () => (await e.db.query('select count(*)::int as n from gps_points'))[0]!.n as number, before = await pts();
  e.clock.t = Date.now() + 5 * 60_000; await e.moveDemo(); assert.equal(await pts(), before);
  await e.ok('admin', 'GET', '/live'); await e.moveDemo(); const after = await pts(); assert.ok(after > before + 10, `${after - before}`);
  await e.processDirty();
  const gaps = await e.db.query(`select max(speed) as v from (select sqrt(power((lat - lag(lat) over w) * 111000, 2) + power((lon - lag(lon) over w) * 100000, 2)) / nullif(extract(epoch from device_time - lag(device_time) over w), 0) as speed from gps_points p join trips t on t.id = p.trip_id where t.status = 'EN_CURSO' and p.device_time > now() - interval '1 minute' window w as (partition by trip_id order by device_time)) x`);
  assert.ok(Number(gaps[0]!.v) < 45, `sin saltos: ${gaps[0]!.v} m/s`);
  // Horas después, con el servidor recién despierto, sigue por la ruta y no llena la base.
  e.clock.t += 20 * 3600_000; await e.relogin(); await e.ok('admin', 'GET', '/live'); await e.moveDemo(); assert.ok((await pts()) - after <= 3 * 181);

  const end = await e.ok('admin', 'POST', '/data/wipe', del('TODO'));
  assert.deepEqual([end.state, end.counts], ['VACIA', { trips: 0, trucks: 0, providers: 0, settlements: 0, messages: 0 }]);
  assert.equal((await e.db.query(`select count(*)::int as n from users where username like 'demo.%'`))[0]!.n, 0);
  assert.equal((await e.call('admin', 'POST', '/data/demo')).status, 202); assert.equal((await wait(e)).state, 'DEMO');
  await e.close();
});
