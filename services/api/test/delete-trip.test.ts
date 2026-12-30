import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { batch, drive, fullTrip, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';
let e: Env;
before(async () => { e = await setup(); }); after(() => e.close());
beforeEach(async () => { await e.db.query(`update trips set status = 'ANULADO' where status = 'EN_CURSO'`); e.advance(3600); await e.relogin(); });
const count = async (t: string, id: string) => (await e.db.query(`select count(*)::int as n from ${t} where trip_id = $1`, [id]))[0]!.n;
const live = async () => (await e.db.query('select trip_id, gps_time from truck_live where truck_id = $1', [e.a.truck.id]))[0];

test('borrar un viaje de prueba: se va con su recorrido, el camión sale del mapa y queda auditado', async () => {
  const { id, pts } = await fullTrip(e, { km: 5 });
  assert.ok(await live());
  assert.deepEqual(await e.ok('admin', 'DELETE', `/trips/${id}`), { ok: true });
  assert.equal((await e.call('admin', 'GET', `/trips/${id}`)).status, 404);
  for (const t of ['gps_points', 'stops', 'trip_events', 'alerts']) assert.equal(await count(t, id), 0, t);
  assert.equal(await live(), undefined);
  const [a] = await e.db.query("select before from audit_log where action = 'BORRAR_VIAJE' and entity_id = $1", [id]);
  assert.equal(a!.before.points, pts.length);
  assert.equal((await e.call('admin', 'DELETE', `/trips/${id}`)).status, 404);
});

test('el camión vuelve a la posición de su viaje anterior', async () => {
  const first = await fullTrip(e, { km: 5 }); e.advance(3600); const second = await fullTrip(e, { km: 5 });
  await e.ok('admin', 'DELETE', `/trips/${second.id}`);
  assert.equal(+(await live())!.gps_time, Date.parse(first.pts.at(-1)!.deviceTime));
  assert.equal((await e.ok('admin', 'GET', `/trips/${first.id}`)).status, 'FINALIZADO');
});

test('borra solo el Administrador', async () => {
  const { id } = await fullTrip(e, { km: 5 });
  for (const u of ['oper', 'fin', 'chofer']) assert.equal((await e.call(u, 'DELETE', `/trips/${id}`)).status, 403, u);
  assert.equal((await e.ok('admin', 'GET', `/trips/${id}`)).id, id);
});

test('no se borra uno en curso, aprobado ni con km ajustados', async () => {
  const s = start(e.a, e.clock.t); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  const code = async (id: string) => { const r = await e.call('admin', 'DELETE', `/trips/${id}`); assert.equal(r.status, 409); return r.body.error?.code ?? r.body.code; };
  assert.equal(await code(s.id), 'VIAJE_EN_CURSO');
  await e.ok('admin', 'POST', `/trips/${s.id}/void`, { reason: 'Era solo una prueba' });
  const t = await fullTrip(e, { km: 5 });
  await e.ok('admin', 'POST', `/trips/${t.id}/adjust-km`, { correctedM: 5100, reason: 'Corrección de prueba' });
  assert.equal(await code(t.id), 'KM_DECIDIDOS');
  await e.db.query(`update trips set status = 'APROBADO' where id = $1`, [t.id]);
  assert.equal(await code(t.id), 'ESTADO');
});

test('un teléfono que reenvía el viaje borrado no lo hace volver y deja de insistir', async () => {
  const s = start(e.a, e.clock.t), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 2 }); e.advance(600);
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts.slice(0, 5) }));
  await e.ok('admin', 'POST', `/trips/${s.id}/void`, { reason: 'Era solo una prueba' }); await e.ok('admin', 'DELETE', `/trips/${s.id}`);
  const other = start(e.a, e.clock.t), ev = { id: randomUUID(), tripId: s.id, kind: 'OBSERVACION', occurredAt: s.startedAt, lat: null, lon: null, note: 'x' };
  const r = await e.ok('chofer', 'POST', '/sync', batch({ starts: [s, other], points: pts, events: [ev as any], finishes: [{ tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: null, notes: null, lastSeq: pts.length }] }));
  assert.deepEqual(r.rejected, []); assert.deepEqual([...r.acked.starts].sort(), [s.id, other.id].sort());
  assert.equal(r.acked.points.length, pts.length); assert.deepEqual([r.acked.events, r.acked.finishes], [[ev.id], [s.id]]);
  assert.equal((await e.call('admin', 'GET', `/trips/${s.id}`)).status, 404); assert.equal(await count('gps_points', s.id), 0);
  assert.equal((await e.ok('admin', 'GET', `/trips/${other.id}`)).status, 'EN_CURSO');
});
