// Resumen del día: cuenta lo real, separa por empresa y no muestra a cada uno más de lo que le toca.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { batch, fullTrip, PASS, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, one: any, two: any, token: string;
const sent: { to: string; note: any }[] = [];
const mine = (url: string) => e.call(null, 'GET', url, undefined, { authorization: `Bearer ${token}` }).then((r) => r.body);
const day = (who: string, d = '2026-06-10') => e.ok(who, 'GET', `/reports/daily?day=${d}`);
before(async () => {
  e = await setup(null, { pushSend: async (to, body) => { sent.push({ to: to.endpoint.split('/').at(-1)!, note: JSON.parse(body) }); return 201; } });
  await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Transporte Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS });
  token = (await e.call(null, 'POST', '/auth/login', { username: 'uno', password: PASS })).body.token;
  await e.ok('admin', 'POST', '/tariffs', { level: 'PROVEEDOR', providerId: e.prov.id, currency: 'PYG', pricePerKm: '5000', validFrom: '2026-01-01' });
  one = await fullTrip(e, { km: 20 }); two = await fullTrip(e, { km: 10, who: 'b' });
  await e.relogin();
});
after(() => e.close());

test('suma los viajes terminados ese día, por empresa, con lo que valen', async () => {
  const d = await day('admin');
  assert.equal(d.day, '2026-06-10'); assert.equal(d.today, true); assert.equal(d.trips, 2); assert.equal(d.distanceM, 30_000); assert.equal(d.trucks, 2); assert.equal(d.onRoad, 0);
  assert.deepEqual(d.amountMinor, { PYG: '100000', USD: '0' }); assert.equal(d.unpriced, 1, 'el otro no tiene tarifa');
  assert.deepEqual(d.groups.map((g: any) => [g.name, g.trips, g.distanceM, g.trucks, g.amountMinor.PYG]), [['Transporte Uno SA', 1, 20_000, 1, '100000'], ['Transporte Dos SA', 1, 10_000, 1, '0']]);
  assert.equal(d.week.length, 7); assert.deepEqual(d.week.at(-1), { day: '2026-06-10', trips: 2, distanceM: 30_000 }); assert.equal(d.week[0].day, '2026-06-04'); assert.equal(d.week[0].trips, 0);
});
test('cada uno ve lo suyo: el supervisor sin importes, el proveedor solo su empresa', async () => {
  const o = await day('oper'); assert.equal(o.trips, 2); assert.equal(o.amountMinor, null); assert.ok(o.groups.every((g: any) => g.amountMinor === null)); assert.equal(o.unpriced, 0);
  const p = await mine('/reports/daily?day=2026-06-10'); assert.equal(p.trips, 1); assert.equal(p.by, 'CAMION'); assert.deepEqual(p.groups.map((g: any) => g.plate), ['AAA111']);
  assert.equal(p.amountMinor.PYG, '100000'); assert.equal(p.week.at(-1).trips, 1); assert.doesNotMatch(JSON.stringify(p), /BBB222|Transporte Dos/);
  assert.equal((await e.call('chofer', 'GET', '/reports/daily')).status, 403);
});
test('lo que hay que mirar: viajes en revisión y alertas sin resolver, sin repetirse', async () => {
  await e.db.query(`update trips set status = 'EN_REVISION', review_reasons = '["COBERTURA_BAJA"]' where id = $1`, [two.id]);
  const raise = (kind: string, tripId: string, key: string) => e.db.query(`insert into alerts(kind, trip_id, truck_id, provider_id, detail, dedupe_key, created_at) select $1, id, truck_id, provider_id, 'x', $3, $4 from trips where id = $2`, [kind, tripId, key, new Date(e.clock.t)]);
  await raise('KM_INCONSISTENTE', two.id, 'k1'); await raise('PERDIDA_GPS', one.id, 'k2');
  const d = await day('admin'); assert.deepEqual(d.attention.map((a: any) => [a.kind, a.tripId]), [['PERDIDA_GPS', one.id], ['REVISAR', two.id]]); assert.deepEqual(d.attention[1].reasons, ['COBERTURA_BAJA']);
  assert.equal(d.trips, 2, 'en revisión también terminó'); assert.equal(d.unpriced, 0, 'todavía no se le pone precio');
  assert.deepEqual((await mine('/reports/daily')).attention, [], 'las alertas son de la oficina y el viaje en revisión es de otra empresa');
  assert.deepEqual((await day('fin')).attention.map((a: any) => a.kind), ['REVISAR']);
  await e.db.query(`update alerts set resolved_at = now() where dedupe_key = 'k2'`); assert.equal((await day('admin')).attention.length, 1);
});
test('los de prueba no cuentan', async () => {
  await e.db.query('update trips set demo = true where id = $1', [two.id]);
  const d = await day('admin'); assert.equal(d.trips, 1); assert.equal(d.trucks, 1); assert.deepEqual(d.attention, []);
  await e.db.query('update trips set demo = false where id = $1', [two.id]);
});
test('el día es el de Paraguay, y un día anterior muestra su semana', async () => {
  // 23:30 del 5 en Asunción ya es 6 en hora universal.
  await e.db.query(`update trips set finished_at = '2026-06-06T02:30:00Z', started_at = '2026-06-06T01:00:00Z' where id = $1`, [two.id]);
  assert.equal((await day('admin', '2026-06-05')).trips, 1); assert.equal((await day('admin', '2026-06-06')).trips, 0);
  const old = await day('admin', '2026-05-20'); assert.equal(old.today, false); assert.equal(old.week.at(-1).day, '2026-05-20'); assert.equal((await day('admin', '2026-06-05')).week.at(-1).day, '2026-06-10');
  assert.equal((await day('admin', '2027-01-01')).day, '2026-06-10', 'lo que todavía no pasó es hoy');
  assert.equal((await e.call('admin', 'GET', '/reports/daily?day=ayer')).status, 400);
});
test('un viaje que quedó abierto de ayer se avisa hoy', async () => {
  const s = start(e.a, Date.parse('2026-06-10T12:40:00Z'), 5000); await e.ok('chofer', 'POST', '/sync', batch({ starts: [s] }));
  await e.db.query(`update trips set started_at = '2026-06-09T12:00:00Z' where id = $1`, [s.id]);
  const d = await day('admin'); assert.equal(d.onRoad, 1); assert.ok(d.attention.some((a: any) => a.kind === 'SIN_CERRAR' && a.tripId === s.id));
  assert.ok((await mine('/reports/daily')).attention.some((a: any) => a.tripId === s.id), 'el proveedor puede cerrarlo');
  assert.equal((await day('admin', '2026-06-09')).attention.length, 0);
});
test('el aviso sale una vez, a la hora elegida, y cada empresa recibe el suyo', async () => {
  const keys = { p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'), auth: randomBytes(16).toString('base64url') };
  await e.relogin();
  await e.ok('admin', 'POST', '/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/oficina', keys });
  await e.call(null, 'POST', '/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/uno', keys }, { authorization: `Bearer ${token}` });
  const told = async () => { await e.push.dispatch(); return sent.filter((x) => x.note.tag === 'resumen'); };
  // 17:59 y 18:00 en Asunción.
  e.clock.t = Date.parse('2026-06-10T20:59:00Z'); assert.equal((await told()).length, 0);
  e.clock.t = Date.parse('2026-06-10T21:00:00Z'); await e.relogin(); const out = await told();
  assert.deepEqual(out.map((x) => x.to).sort(), ['oficina', 'uno']);
  const office = out.find((x) => x.to === 'oficina')!.note; assert.match(office.body, /^1 viaje · 20 km · 1 en camino · \d para revisar$/); assert.equal(office.url, '/reportes?dia=2026-06-10');
  assert.doesNotMatch(JSON.stringify(out), /Gs|100000/);
  e.advance(1800); assert.equal((await told()).length, 2, 'no se repite');
  await e.ok('admin', 'PUT', '/settings/alerts', { dailyHour: null });
  e.clock.t = Date.parse('2026-06-11T22:00:00Z'); await e.relogin(); assert.equal((await told()).length, 2, 'apagado');
  assert.equal((await e.call('admin', 'PUT', '/settings/alerts', { dailyHour: 24 })).status, 400);
});
