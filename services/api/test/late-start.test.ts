// Viajes que salieron desde la web con el servidor apagado y llegan después.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { drive, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, n = 0;
const PHONE = 'celular-sin-red';
before(async () => { e = await setup(); });
after(() => e.close());
const pair = async () => ({ k: await e.ok('admin', 'POST', '/trucks', { plate: `LAT${100 + ++n}`, providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO' }), d: await e.ok('admin', 'POST', '/drivers', { fullName: `Chofer Tarde ${n}`, providerId: e.prov.id }) });
const at = (ms: number) => new Date(ms).toISOString();
const go = (k: any, d: any, id: string, ms: number, over: object = {}) => ({ id, startedAt: at(ms), here: true, deviceId: PHONE, truckId: k.id, driverId: d.id, lat: -25.3, lon: -57.5, ...over });
const web = (id: string, truckId: string, ms: number, km: number) => drive({ tripId: id, truckId, startMs: ms, km, seq0: 1, lon0: -57.5 }).map(({ tripId: _t, truckId: _k, source, online, mocked, ...p }) => p);
const trip = (id: string) => e.db.query('select id, status, started_at, finished_at, conflict_with, device_id, review_reasons from trips where id = $1', [id]).then((r) => r[0]!);
const send = async (id: string, k: any, ms: number, km: number) => { const p = web(id, k.id, ms, km); for (let i = 0; i < p.length; i += 500) await e.ok('admin', 'POST', `/trips/${id}/points`, { deviceId: PHONE, points: p.slice(i, i + 500) }); return Date.parse(p.at(-1)!.deviceTime); };

test('el viaje entero se hizo sin servidor: llega con su hora, sus km y una sola vez', async () => {
  const { k, d } = await pair(), id = randomUUID(), t0 = e.clock.t; e.advance(3 * 3600);
  const body = go(k, d, id, t0, { destinationPlaceId: randomUUID() }), one = await e.ok('admin', 'POST', '/trips/start', body);
  assert.equal(one.trip.id, id); assert.equal(Date.parse(one.trip.startedAt), t0, 'sale a la hora en que salió, no a la que llegó');
  // Se perdió la respuesta: el mismo pedido no crea otro.
  assert.equal((await e.ok('admin', 'POST', '/trips/start', body)).trip.id, id);
  const end = await send(id, k, t0, 20), done = await e.ok('admin', 'POST', `/trips/${id}/finish`, { deviceId: PHONE, finishedAt: at(end + 1000) });
  assert.ok(Math.abs(done.gpsM - 20_000) < 100, `${done.gpsM}`); assert.equal(Date.parse(done.finishedAt), end + 1000);
  // También después de cerrado.
  assert.equal((await e.ok('admin', 'POST', '/trips/start', body)).trip.status, done.status);
  assert.equal((await e.db.query('select count(*)::int as n from trips where truck_id = $1', [k.id]))[0]!.n, 1);
});

test('dos viajes seguidos sin servidor: llegan los dos aunque el segundo llegue primero', async () => {
  const { k, d } = await pair(), a = randomUUID(), b = randomUUID(), t0 = e.clock.t, t1 = t0 + 2 * 3600_000; e.advance(4 * 3600);
  await e.ok('admin', 'POST', '/trips/start', go(k, d, a, t0));
  await e.ok('admin', 'POST', '/trips/start', go(k, d, b, t1));
  assert.equal((await trip(b)).conflict_with, a);
  const end = await send(a, k, t0, 5); await e.ok('admin', 'POST', `/trips/${a}/finish`, { deviceId: PHONE, finishedAt: at(end + 1000) });
  // Ya se sabe que el primero había terminado antes: no hay choque y el segundo queda en el mapa.
  const two = await trip(b); assert.equal(two.conflict_with, null); assert.deepEqual(two.review_reasons, []); assert.equal(two.status, 'EN_CURSO');
  const last = await send(b, k, t1, 5); assert.equal((await e.ok('admin', 'GET', '/live')).items.find((x: any) => x.truckId === k.id).tripId, b);
  await e.ok('admin', 'POST', `/trips/${b}/finish`, { deviceId: PHONE, finishedAt: at(last + 1000) });
});

test('mientras tanto el camión salió con otro teléfono: no se rechaza ni se pisa, queda para revisar', async () => {
  const { k, d } = await pair(), id = randomUUID(), t0 = e.clock.t; e.advance(600);
  const on = await e.ok('admin', 'POST', '/trips/start', { here: true, deviceId: 'otro-celular', truckId: k.id, driverId: d.id, lat: -25.3, lon: -57.5 });
  await e.ok('admin', 'POST', '/trips/start', go(k, d, id, t0));
  const t = await trip(id); assert.equal(t.conflict_with, on.trip.id); assert.deepEqual(t.review_reasons, ['VIAJE_SIMULTANEO']);
  await send(id, k, t0, 1);
  assert.equal((await e.ok('admin', 'GET', '/live')).items.find((x: any) => x.truckId === k.id).tripId, on.trip.id, 'el mapa sigue al que ya estaba');
});

test('un camión dado de baja después no hace perder el viaje; un viaje borrado no vuelve', async () => {
  const { k, d } = await pair(), id = randomUUID(), t0 = e.clock.t; e.advance(600);
  await e.ok('admin', 'PATCH', `/trucks/${k.id}`, { status: 'INACTIVO' });
  await e.ok('admin', 'POST', '/trips/start', go(k, d, id, t0)); assert.equal((await trip(id)).status, 'EN_CURSO');
  const gone = randomUUID(); await e.db.query('insert into deleted_trips(id, deleted_at, deleted_by) values ($1, now(), (select id from users limit 1))', [gone]);
  const r = await e.call('admin', 'POST', '/trips/start', go(k, d, gone, t0)); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'VIAJE_BORRADO');
});

test('una hora futura no se cree, y otro teléfono no puede usar ese viaje', async () => {
  const { k, d } = await pair(), id = randomUUID();
  const r = await e.ok('admin', 'POST', '/trips/start', go(k, d, id, e.clock.t + 9 * 3600_000)); assert.ok(Date.parse(r.trip.startedAt) <= e.clock.t);
  assert.equal((await e.call('admin', 'POST', '/trips/start', { ...go(k, d, id, e.clock.t), deviceId: 'ajeno-celular' })).status, 409);
});
