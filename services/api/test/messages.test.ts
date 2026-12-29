// Mensajes entre la oficina y los proveedores, avisos y actividad.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fullTrip, PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env;
const tok: Record<string, string> = {};
const as = (who: string, method: string, url: string, body?: unknown) => (tok[who] ? e.call(null, method, url, body, { authorization: `Bearer ${tok[who]}` }) : e.call(who, method, url, body));
const ok = async (who: string, method: string, url: string, body?: unknown) => { const r = await as(who, method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const send = (who: string, prov: string, body: object) => as(who, 'POST', `/chats/${prov}/messages`, { id: randomUUID(), ...body });
const unread = async (who: string, prov: string) => (await ok(who, 'GET', '/chats')).items.find((c: any) => c.providerId === prov).unread;

before(async () => {
  e = await setup();
  for (const [u, p] of [['uno', e.prov.id], ['dos', e.prov2.id]] as const) { await e.ok('admin', 'POST', '/users', { username: u, fullName: `Cuenta ${u}`, role: 'PROVEEDOR', providerId: p, password: PASS }); tok[u] = (await e.call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token; }
  await e.relogin();
});
after(() => e.close());

test('cada proveedor ve y escribe solo en su conversación', async () => {
  assert.equal((await send('uno', e.prov.id, { body: 'Buen día' })).status, 201);
  assert.deepEqual((await ok('uno', 'GET', '/chats')).items.map((c: any) => c.providerId), [e.prov.id]);
  assert.equal((await ok('admin', 'GET', '/chats')).items.length, 2);
  for (const [m, u, b] of [['GET', 'messages'], ['POST', 'messages', { id: randomUUID(), body: 'x' }], ['POST', 'read', { seq: 1 }]] as [string, string, object?][]) assert.equal((await as('dos', m, `/chats/${e.prov.id}/${u}`, b)).status, 404);
  for (const who of ['fin', 'chofer']) { assert.equal((await as(who, 'GET', '/chats')).status, 403); assert.equal((await send(who, e.prov.id, { body: 'x' })).status, 403); }
  for (const who of ['uno', 'fin', 'chofer']) assert.equal((await as(who, 'GET', '/activity')).status, 403);
});

test('sin leer: cuenta lo del otro lado, por usuario, y no vuelve atrás', async () => {
  assert.equal(await unread('admin', e.prov.id), 1); assert.equal(await unread('uno', e.prov.id), 0);
  const t = await ok('admin', 'GET', `/chats/${e.prov.id}/messages`), last = t.items.at(-1).seq;
  await ok('admin', 'POST', `/chats/${e.prov.id}/read`, { seq: last + 1000 });
  assert.equal(await unread('admin', e.prov.id), 0); assert.equal(await unread('oper', e.prov.id), 1);
  assert.equal((await ok('uno', 'GET', `/chats/${e.prov.id}/messages`)).seenSeq, last, 'el proveedor ve que lo leyeron');
  await send('uno', e.prov.id, { body: 'Otro' }); await ok('admin', 'POST', `/chats/${e.prov.id}/read`, { seq: 0 });
  assert.equal(await unread('admin', e.prov.id), 1, 'leer de más no tapa lo que llega después');
  await send('admin', e.prov.id, { body: 'Recibido' });
  assert.equal(await unread('uno', e.prov.id), 1);
});

test('repetir el envío no duplica el mensaje ni la alerta', async () => {
  const id = randomUUID(), b = { id, kind: 'ACCIDENTE', body: 'Choque en ruta 2', lat: -25.3, lon: -57.4 };
  assert.equal((await send('uno', e.prov.id, b)).status, 201); assert.equal((await send('uno', e.prov.id, b)).status, 201);
  assert.equal((await ok('uno', 'GET', `/chats/${e.prov.id}/messages`)).items.filter((m: any) => m.id === id).length, 1);
  const alerts = (await ok('admin', 'GET', '/alerts?open=true&kind=REPORTE')).items;
  assert.equal(alerts.length, 1); assert.equal(alerts[0].detail, 'Accidente: Choque en ruta 2'); assert.equal(alerts[0].providerId, e.prov.id);
  assert.equal((await send('dos', e.prov2.id, b)).status, 409, 'otro usuario no puede reusar el identificador');
  await ok('admin', 'POST', `/alerts/${alerts[0].id}/resolve`, { resolution: 'Grúa enviada' });
  assert.equal((await ok('uno', 'GET', `/chats/${e.prov.id}/messages`)).items.find((m: any) => m.id === id).resolved, true);
});

test('valida lo que se manda', async () => {
  assert.equal((await send('uno', e.prov.id, { body: '  ' })).status, 400);
  assert.equal((await send('uno', e.prov.id, { kind: 'OTRO' })).status, 400);
  assert.equal((await send('uno', e.prov.id, { body: 'x', lat: -25 })).status, 400);
  assert.equal((await send('admin', e.prov.id, { kind: 'ACCIDENTE' })).status, 400, 'la oficina no manda avisos');
  const late = (await send('uno', e.prov.id, { body: 'del futuro', sentAt: new Date(e.clock.t + 9e6).toISOString() })).body;
  assert.equal(Date.parse(late.sentAt), e.clock.t);
});

test('un aviso en viaje lleva camión y conductor, y no acepta un viaje ajeno', async () => {
  const { id: tripId } = await fullTrip(e); await e.relogin();
  const m = (await send('uno', e.prov.id, { kind: 'AVERIA', tripId })).body;
  assert.equal(m.plate, 'AAA111'); assert.equal(m.senderName, 'Conductor AAA111');
  assert.equal((await send('dos', e.prov2.id, { kind: 'AVERIA', tripId })).status, 404);
});

test('la actividad cuenta inicio, fin y avisos, del último al primero', async () => {
  const all = (await ok('admin', 'GET', '/activity')).items, kinds = all.map((x: any) => x.kind);
  for (const k of ['INICIO', 'FIN', 'REPORTE']) assert.ok(kinds.includes(k), k);
  assert.deepEqual(all.map((x: any) => x.at), all.map((x: any) => x.at).toSorted().reverse());
  const fin = all.find((x: any) => x.kind === 'FIN'); assert.equal(fin.plate, 'AAA111'); assert.ok(fin.distanceM > 19_000);
  assert.ok((await ok('admin', 'GET', '/activity?kind=REPORTE')).items.every((x: any) => x.kind === 'REPORTE'));
  assert.equal((await ok('admin', 'GET', `/activity?providerId=${e.prov2.id}`)).items.length, 0);
  assert.equal((await ok('admin', 'GET', '/activity?q=%25')).items.length, 0, 'el comodín se busca como texto');
  assert.equal((await ok('admin', 'GET', '/activity?q=aaa111&kind=INICIO')).items.length, 1);
  const p1 = await ok('admin', 'GET', '/activity?limit=2'), p2 = await ok('admin', 'GET', `/activity?limit=2&cursor=${p1.nextCursor}`);
  assert.deepEqual([...p1.items, ...p2.items].map((x: any) => x.id), all.slice(0, 4).map((x: any) => x.id));
});

test('las paradas aparecen con su lugar y las abiertas sin fin', async () => {
  const [t] = await e.db.query(`select id from trips limit 1`);
  await e.db.query(`insert into stops(trip_id, lat, lon, started_at, ended_at, duration_s, kind) values ($1, -25.3, -57.4, $2, null, 600, 'PROLONGADA'), ($1, -25.3, -57.4, $3, $2, 600, 'EN_DESTINO'), ($1, -25.3, -57.4, $4, $2, 600, 'EN_DEPOSITO')`, [t!.id, new Date(e.clock.t), new Date(e.clock.t - 1e6), new Date(e.clock.t - 2e6)]);
  const parada = (await ok('admin', 'GET', '/activity?kind=PARADA')).items; assert.equal(parada.length, 1); assert.equal(parada[0].endedAt, null);
  assert.equal((await ok('admin', 'GET', '/activity?kind=LLEGADA')).items.length, 1);
});

test('los mensajes automáticos cuentan el viaje y el aviso, sin sumar a lo no leído', async () => {
  const url = `/chats/${e.prov.id}/messages`, t = await ok('uno', 'GET', url), of = (k: string) => t.auto.filter((a: any) => a.kind === k);
  assert.equal(of('INICIO').length, 1); assert.equal(of('FIN')[0].plate, 'AAA111'); assert.ok(of('FIN')[0].distanceM > 19_000);
  assert.equal(of('RECIBIDO').length, t.items.filter((m: any) => m.kind !== 'TEXTO').length);
  assert.equal(of('RESUELTO').length, 1); assert.equal(of('RESUELTO')[0].sub, 'ACCIDENTE');
  assert.ok(!JSON.stringify(t.auto).includes('Grúa enviada'), 'la nota interna no sale');
  assert.deepEqual((await ok('dos', 'GET', `/chats/${e.prov2.id}/messages`)).auto, [], 'nada de otro proveedor');
  // De a páginas sale lo mismo, una sola vez.
  const ids: string[] = []; let before: string | null = '';
  do { const p: any = await ok('uno', 'GET', `${url}?limit=2${before && `&before=${before}`}`); ids.push(...p.auto.map((a: any) => a.id)); before = p.nextCursor; } while (before);
  assert.deepEqual(ids.toSorted(), t.auto.map((a: any) => a.id).toSorted());
  await ok('uno', 'POST', `/chats/${e.prov.id}/read`, { seq: t.items.at(-1).seq });
  await fullTrip(e); await e.relogin(); assert.equal(await unread('uno', e.prov.id), 0); assert.equal((await ok('uno', 'GET', url)).auto.filter((a: any) => a.kind === 'INICIO').length, 2);
});
