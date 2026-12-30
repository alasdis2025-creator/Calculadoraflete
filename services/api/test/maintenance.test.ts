import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullTrip, PASS, setup } from './helpers.ts';

const wait = async (e: Awaited<ReturnType<typeof setup>>) => { for (let i = 0; i < 600; i++) { const s = await e.ok('admin', 'GET', '/data'); if (s.state !== 'CARGANDO') return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('no terminó'); };
const del = (scope: string, over = {}) => ({ scope, confirm: 'BORRAR', password: PASS, ...over });

test('apagado: no se borra nada', async () => {
  const e = await setup();
  assert.equal((await e.ok('admin', 'GET', '/data')).enabled, false);
  assert.equal((await e.call('admin', 'POST', '/data/wipe', del('TODO'))).body.error.code, 'APAGADO');
  await e.close();
});

test('borrar pide administrador, la palabra y la contraseña', async () => {
  const e = await setup(null, { demoTools: true });
  for (const who of ['oper', 'fin', 'chofer']) for (const [m, u] of [['GET', '/data'], ['POST', '/data/demo'], ['POST', '/data/wipe']]) assert.equal((await e.call(who, m!, u!, m === 'GET' ? undefined : del('TODO'))).status, 403);
  assert.equal((await e.call('admin', 'POST', '/data/wipe', del('TODO', { confirm: 'borrar' }))).status, 400);
  const bad = await e.call('admin', 'POST', '/data/wipe', del('TODO', { password: 'otra-clave-123' }));
  assert.deepEqual([bad.status, bad.body.error.code], [403, 'CLAVE']);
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

test('demostración: usa camiones reales sin viajes, no toca plata ni reportes, y se saca entera', { timeout: 60_000 }, async () => {
  const e = await setup(null, {}, false); e.clock.t = Date.now(); await e.relogin();
  await e.ok('admin', 'POST', '/tariffs', { pricePerKm: '1000', currency: 'PYG', validFrom: '2026-01-01' });
  for (let i = 0; i < 5; i++) await e.ok('admin', 'POST', '/trucks', { plate: `ZZZ10${i}`, providerId: i % 2 ? e.prov.id : e.prov2.id, vehicleType: 'CAMION_MEDIANO' });
  await e.db.query("insert into trips(id, provider_id, truck_id, driver_id, status, scheduled_for) values (gen_random_uuid(),$1,$2,$3,'PROGRAMADO',now())", [e.prov.id, e.a.truck.id, e.a.driver.id]);
  assert.equal((await e.call('oper', 'POST', '/data/demo')).status, 403);
  const on = await e.ok('admin', 'POST', '/data/demo'); assert.equal(on.demo, true);
  assert.equal((await e.call('admin', 'POST', '/data/demo')).body.error.code, 'YA_CARGADA');
  await e.processDirty(); await e.processDirty();
  const demo = await e.db.query('select t.id, t.status, t.gps_m, t.truck_id, k.plate from trips t join trucks k on k.id = t.truck_id where t.demo order by t.code');
  assert.equal(demo.length, 6); assert.ok(!demo.some((r) => r.truck_id === e.a.truck.id), 'el que ya tiene viajes no se usa');
  assert.deepEqual(demo.map((r) => r.status), ['EN_CURSO', 'EN_CURSO', 'EN_CURSO', 'FINALIZADO', 'FINALIZADO', 'EN_CURSO']); assert.ok(demo.every((r) => r.gps_m > 40_000), JSON.stringify(demo));
  // Nada de plata, ni a mano.
  assert.equal((await e.call('admin', 'POST', `/trips/${demo[3]!.id}/approve`)).body.error.code, 'ES_PRUEBA');
  assert.equal((await e.call('admin', 'POST', `/trips/${demo[3]!.id}/adjust`, { correctedKm: 10, correctedM: 10_000, reason: 'motivo largo de prueba' })).status >= 400, true);
  const d = await e.ok('admin', 'GET', '/dashboard'); assert.deepEqual([d.distanceM, d.tripsFinished, d.estimatedMinor.PYG], [0, 0, '0']);
  assert.ok((await e.ok('admin', 'GET', '/live')).items.some((x: any) => x.demo && x.plate === demo[0]!.plate));
  assert.ok((await e.ok('admin', 'GET', '/trips?limit=50')).items.some((x: any) => x.demo));
  // Avanza con el panel abierto y termina al llegar.
  const n = async () => (await e.db.query('select count(*)::int as n from gps_points'))[0]!.n as number, was = await n();
  e.clock.t += 5 * 60_000; await e.ok('admin', 'GET', '/live'); await e.moveDemo(); assert.ok((await n()) > was + 10);
  for (let i = 0; i < 6; i++) { e.clock.t += 2 * 3600_000; await e.relogin(); await e.ok('admin', 'GET', '/live'); await e.moveDemo(); }
  // Los que llegaron salen de vuelta en un viaje nuevo: el mapa no se queda vacío.
  assert.deepEqual((await e.db.query("select status from trips where demo and code in ('PRUEBA-01','PRUEBA-02') order by code")).map((r) => r.status), ['FINALIZADO', 'FINALIZADO']);
  const live = await e.db.query("select t.truck_id, t.id, t.origin_text from trips t where t.demo and t.status = 'EN_CURSO' order by t.code"); assert.equal(live.length, 4); assert.ok((await e.db.query("select 1 from trips where demo and origin_text <> 'San Lorenzo'")).length);
  assert.ok((await e.db.query("select count(*)::int as n from trips where demo and status = 'FINALIZADO' group by truck_id")).every((r) => r.n <= 2));
  // Sale de verdad con el camión de una prueba: la prueba se corta.
  const k = demo[2]!.truck_id, prov = (await e.db.query('select provider_id from trucks where id = $1', [k]))[0]!.provider_id, dr = await e.ok('admin', 'POST', '/drivers', { fullName: 'Chofer Real', providerId: prov });
  const opts = await e.ok('admin', 'GET', '/trips/start-options'); assert.equal(opts.trucks.find((x: any) => x.id === k).tripId, null); assert.ok(!opts.drivers.some((x: any) => /prueba/.test(x.fullName)));
  const real = await e.call('admin', 'POST', '/trips/start', { truckId: k, driverId: dr.id }); assert.equal(real.status, 201, JSON.stringify(real.body));
  assert.equal((await e.db.query('select status from trips where id = $1', [live.find((r) => r.truck_id === k)!.id]))[0]!.status, 'ANULADO');
  const off = await e.ok('admin', 'POST', '/data/demo/stop'); assert.equal(off.demo, false);
  assert.equal((await e.db.query('select count(*)::int as n from trips where demo'))[0]!.n, 0); assert.equal((await e.db.query('select count(*)::int as n from drivers where demo'))[0]!.n, 0); assert.equal(await n(), 0);
  assert.equal((await e.db.query('select status from trips where id = $1', [real.body.trip.id]))[0]!.status, 'EN_CURSO'); assert.equal((await e.db.query('select count(*)::int as n from trucks'))[0]!.n, 7);
  await e.close();
});
