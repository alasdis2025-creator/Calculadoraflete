// Notificaciones: a quién le llegan, una sola vez, y a quién no.
import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { validEndpoint } from '../src/push.ts';
import { fullTrip, PASS, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, status = 201;
const got: { to: string; title: string; body: string; url: string; urgent?: boolean }[] = [], tok: Record<string, string> = {};
const ep = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
const keys = () => { const k = createECDH('prime256v1'); k.generateKeys(); return { p256dh: k.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }; };
const as = (who: string, method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${tok[who]}` });
const login = async (u: string) => { tok[u] = (await e.call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token; };
const join = (who: string, name: string, over: object = {}) => as(who, 'POST', '/push/subscribe', { endpoint: ep(name), keys: keys(), ...over });
const say = (who: string, prov: string, body: object) => as(who, 'POST', `/chats/${prov}/messages`, { id: randomUUID(), ...body });
const titles = (to: string) => got.filter((g) => g.to === to).map((g) => g.title);
const flush = async () => { await e.push.dispatch(); await new Promise((r) => setTimeout(r, 20)); };

before(async () => {
  e = await setup(null, { pushSend: async (to, body) => { got.push({ to: to.endpoint.split('/').at(-1)!, ...JSON.parse(body) }); return status; } });
  for (const [u, p] of [['uno', e.prov.id], ['dos', e.prov2.id]] as const) await e.ok('admin', 'POST', '/users', { username: u, fullName: u, role: 'PROVEEDOR', providerId: p, password: PASS });
  for (const u of ['admin', 'oper', 'fin', 'uno', 'dos']) await login(u);
  for (const u of ['admin', 'uno', 'dos']) assert.equal((await join(u, u)).status, 200);
  assert.deepEqual((await join('oper', 'oper', { trips: false })).body, { trips: false });
  await flush();
  assert.deepEqual(titles('admin'), ['Notificaciones activadas']);
  await join('admin', 'admin'); await flush(); assert.equal(titles('admin').length, 1, 'volver a entrar no saluda de nuevo');
});
beforeEach(() => { got.length = 0; status = 201; e.advance(5); });
after(() => e.close());

test('solo se le escribe a los servicios de los navegadores', async () => {
  for (const ok of [ep('x'), 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) assert.ok(validEndpoint(ok), ok);
  for (const no of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.malo.com/x', 'https://malofcm.googleapis.com.ar/x', 'https://fcm.googleapis.com:8080/x', 'https://fcm.googleapis.com@malo.com/x', 'nada']) assert.ok(!validEndpoint(no), no);
  assert.equal((await as('uno', 'POST', '/push/subscribe', { endpoint: 'https://127.0.0.1/x', keys: keys() })).status, 400);
  assert.equal((await as('uno', 'POST', '/push/subscribe', { endpoint: ep('z'), keys: { p256dh: 'corta', auth: 'x' } })).status, 400);
  assert.equal((await as('fin', 'GET', '/push/key')).status, 403);
  assert.equal(Buffer.from((await as('uno', 'GET', '/push/key')).body.publicKey, 'base64url').length, 65);
});

test('el accidente llega a la oficina, urgente y una sola vez', async () => {
  await say('uno', e.prov.id, { kind: 'ACCIDENTE', body: 'Choque, km 40', lat: -25.3, lon: -57.4 });
  await flush(); await Promise.all([e.push.dispatch(), e.push.dispatch()]); await flush();
  for (const o of ['admin', 'oper']) assert.deepEqual(titles(o), ['Accidente · Transporte Uno SA']);
  assert.deepEqual([titles('uno'), titles('dos')], [[], []]);
  assert.equal(got[0]!.urgent, true); assert.match(got[0]!.url, /chat=.*punto=-25\.3%2C-57\.4/);
});

test('la respuesta llega solo a ese proveedor', async () => {
  await say('admin', e.prov.id, { body: 'Va la grúa' }); await flush();
  assert.deepEqual(got.map((g) => [g.to, g.title, g.body]), [['uno', 'Administración', 'Va la grúa']]);
});

test('los viajes llegan a quien los pidió', async () => {
  await fullTrip(e); await e.relogin(); await flush();
  assert.deepEqual(titles('admin').toSorted(), ['AAA111 · Finalizó viaje', 'AAA111 · Inició viaje']);
  assert.deepEqual(titles('oper'), []); assert.deepEqual(titles('uno'), []);
});

test('un viaje programado avisa al crearlo, media hora antes y a la hora; al salir deja de avisar', async () => {
  const at = (min: number) => new Date(e.clock.t + min * 60_000).toISOString(), plan = (min: number) => e.ok('admin', 'POST', '/trips', { truckId: e.a.truck.id, driverId: e.a.driver.id, scheduledFor: at(min) });
  const t = await plan(120); e.advance(1); await flush();
  assert.deepEqual(titles('uno'), ['AAA111 · Viaje programado']); assert.deepEqual([titles('dos'), titles('admin')], [[], []]);
  assert.deepEqual((await as('uno', 'GET', '/trips/upcoming')).body.items.map((x: any) => [x.id, x.plate]), [[t.id, 'AAA111']]);
  assert.deepEqual((await as('dos', 'GET', '/trips/upcoming')).body.items, []); assert.equal((await as('fin', 'GET', '/trips/upcoming')).status, 403);
  got.length = 0; e.advance(80 * 60); await flush(); assert.deepEqual(got, []);
  e.advance(10 * 60); await flush(); await flush(); assert.deepEqual(titles('uno'), ['AAA111 · Sale en 30 min']);
  got.length = 0; e.advance(30 * 60); await flush();
  assert.deepEqual(titles('uno'), ['AAA111 · Hora de salir']); assert.deepEqual(titles('admin'), ['AAA111 · Hora de salir']); assert.deepEqual([titles('dos'), titles('oper')], [[], []]);
  await e.ok('admin', 'POST', `/trips/${t.id}/void`, { reason: 'Se suspendió la carga' });
  // Sobre la hora: no repite "sale en 30 min".
  got.length = 0; const late = await plan(10); e.advance(1); await flush(); assert.deepEqual(titles('uno'), ['AAA111 · Viaje programado']);
  await e.ok('admin', 'POST', `/trips/${late.id}/void`, { reason: 'Se suspendió la carga' });
  got.length = 0; e.advance(11 * 60); await flush(); assert.deepEqual(got, []); assert.deepEqual((await as('uno', 'GET', '/trips/upcoming')).body.items, []);
});

test('quien activa después no recibe lo de antes', async () => {
  await say('uno', e.prov.id, { body: 'viejo' }); await flush(); e.advance(5); got.length = 0;
  await login('admin2'); await join('admin2', 'nuevo'); await flush();
  assert.deepEqual(titles('nuevo'), ['Notificaciones activadas']);
});

test('el mismo teléfono con otra persona pasa a ser de la otra', async () => {
  await join('dos', 'uno'); await flush(); got.length = 0;
  await say('admin', e.prov.id, { body: 'privado de uno' }); await flush();
  assert.deepEqual(got, []);
  await join('uno', 'uno'); await flush();
});

test('reintenta si el servicio falla y olvida al que ya no existe', async () => {
  status = 503; await say('admin', e.prov2.id, { body: 'a' }); await flush(); await new Promise((r) => setTimeout(r, 30));
  assert.equal(titles('dos').length, 3);
  got.length = 0; status = 410; e.advance(5); await say('admin', e.prov2.id, { body: 'b' }); await flush();
  assert.equal(titles('dos').length, 1);
  got.length = 0; status = 201; await say('admin', e.prov2.id, { body: 'c' }); await flush(); assert.deepEqual(got, []);
});

test('camión sin GPS: avisa a la oficina y a su proveedor, con el motivo y una sola vez', async () => {
  const lost = () => got.filter((g) => /Sin GPS|Sin transmitir/.test(g.title)).map((g) => [g.to, g.title, g.body]);
  const id = randomUUID(), at = () => new Date(e.clock.t).toISOString();
  const sync = (over: object) => e.ok('chofer', 'POST', '/sync', { batchId: randomUUID(), deviceId: 'tel-gps', sentAt: at(), pendingAfter: 0, starts: [], points: [], events: [], finishes: [], ...over });
  const s = start(e.a, e.clock.t, 9000, id);
  await e.relogin(); await sync({ starts: [s] });
  await e.evaluateAlerts(); await flush(); assert.deepEqual(lost(), [], 'recién salido todavía está buscando');
  await sync({ events: [{ id: randomUUID(), tripId: id, kind: 'GPS_PERDIDO', occurredAt: at(), lat: null, lon: null, note: 'La ubicación del teléfono está apagada.' }] });
  await e.evaluateAlerts(); await e.evaluateAlerts(); await flush(); await flush();
  assert.deepEqual(lost().map((x) => x[0]).sort(), ['admin', 'nuevo', 'uno'], 'la oficina y el proveedor del camión, no el otro'); assert.match(lost()[0]![2]!, /^GPS apagado en el teléfono/); assert.ok(got.filter((g) => /Sin GPS/.test(g.title)).every((g) => g.urgent));
  // El mismo corte no vuelve a avisar cuando además pasa el tiempo.
  e.advance(15 * 60); await e.evaluateAlerts(); await flush(); assert.equal(lost().length, 3);
});

test('cuando un proveedor saca, repite o vuelve a descargar un reporte, se entera la oficina y sin importes', async () => {
  const { id } = await fullTrip(e, { km: 15, who: 'b' }); await e.relogin(); await login('dos'); await flush(); got.length = 0;
  assert.equal((await as('dos', 'POST', '/reports/made', { tripIds: [id] })).status, 200); await flush(); e.advance(5);
  assert.equal((await as('dos', 'POST', '/reports/made', { tripIds: [id], again: true })).status, 200); await flush(); e.advance(5);
  const [m] = (await as('dos', 'GET', '/reports/made')).body.items; assert.equal((await as('dos', 'POST', `/reports/made/${m.id}/pdf`, {})).status, 200); await flush(); await flush();
  const want = ['Sacó un reporte', 'Volvió a sacar un reporte', 'Volvió a descargar un reporte'].map((t) => `${e.prov2.legalName} · ${t}`);
  for (const o of ['admin', 'oper']) assert.deepEqual(titles(o), want);
  assert.deepEqual([titles('uno'), titles('dos')], [[], []]);
  assert.equal(got[0]!.url, '/reportes?ver=hechos'); assert.match(got[0]!.body, /^RP-\d{6} · 1 viaje · /); assert.ok(!/Gs|₲|USD/.test(got.map((g) => g.body).join()));
  got.length = 0; assert.equal((await as('admin', 'POST', '/reports/made', { tripIds: [id], again: true })).status, 200); await flush(); assert.deepEqual(got, [], 'lo que saca la oficina no se avisa a sí misma');
});

test('al salir, al desactivar o al bloquear el usuario deja de recibir', async () => {
  await as('oper', 'POST', '/push/unsubscribe', { endpoint: ep('admin') }); // la de otro no se toca
  await say('uno', e.prov.id, { body: '1' }); await flush(); assert.equal(titles('admin').length, 1);
  await as('oper', 'POST', '/push/unsubscribe', { endpoint: ep('oper') }); await as('admin', 'POST', '/auth/logout'); got.length = 0;
  await say('uno', e.prov.id, { body: '2' }); await flush(); assert.deepEqual([titles('admin'), titles('oper')], [[], []]);
  await e.ok('admin2', 'PATCH', `/users/${(await e.db.query("select id from users where username = 'uno'"))[0]!.id}`, { active: false }); got.length = 0;
  await e.call('admin2', 'POST', `/chats/${e.prov.id}/messages`, { id: randomUUID(), body: '3' }); await flush(); assert.deepEqual(titles('uno'), []);
});
