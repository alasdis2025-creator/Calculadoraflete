import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASS, batch, drive, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';
const KEY = 'clave-gateway-de-prueba'; let e: Env;
before(async () => { e = await setup(KEY); }); after(() => e.close());

test('cada rol llega solo a lo suyo', async () => {
  const st = async (as: string | null, m: string, u: string, b?: unknown) => (await e.call(as, m, u, b)).status;
  for (const u of ['/dashboard', '/live', '/trips', '/settlements', '/audit', '/users', '/providers', '/settings']) assert.equal(await st('chofer', 'GET', u), 403, u);
  for (const u of ['/dashboard', '/live', '/sync', '/driver/bootstrap']) assert.equal(await st(null, u === '/sync' ? 'POST' : 'GET', u), 401, u);
  assert.equal(await st('oper', 'GET', '/settlements'), 403); assert.equal(await st('fin', 'GET', '/live'), 403); assert.equal(await st('oper', 'POST', '/providers', {}), 403); assert.equal(await st('fin', 'GET', '/users'), 403);
});
test('el conductor ve los camiones de su proveedor, el suyo primero, y ninguno de otro', async () => {
  const plates = async () => (await e.ok('chofer', 'GET', '/driver/bootstrap')).trucks.map((t: any) => [t.plate, t.size, t.mine, t.inUse]);
  assert.deepEqual(await plates(), [['AAA111', 'GRANDE', true, false]]);
  const add = (plate: string, over = {}) => e.ok('admin', 'POST', '/trucks', { plate, providerId: e.prov.id, vehicleType: 'CAMION_MEDIANO', ...over });
  await add('AAA000', { size: 'ABIERTO' }); await add('AAA999', { status: 'INACTIVO' });
  assert.deepEqual(await plates(), [['AAA111', 'GRANDE', true, false], ['AAA000', 'ABIERTO', false, false]]);
});
test('la contraseña nunca sale ni queda en auditoría', async () => {
  const u = await e.ok('admin', 'POST', '/users', { username: 'Nueva', fullName: 'N', role: 'OPERADOR', password: 'otra-clave-larga' });
  const all = JSON.stringify([u, await e.ok('admin', 'GET', '/users'), await e.ok('admin', 'GET', '/audit')]); assert.doesNotMatch(all, /otra-clave-larga|scrypt|passwordHash/);
});
test('bloqueo tras cinco intentos y baja inmediata de sesiones', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await e.call(null, 'POST', '/auth/login', { username: 'fin', password: 'mala' })).status, 401);
  assert.equal((await e.call(null, 'POST', '/auth/login', { username: 'fin', password: PASS })).status, 429);
  await e.ok('admin', 'PATCH', `/users/${e.users.fin}`, { active: false }); assert.equal((await e.call('fin', 'GET', '/auth/me')).status, 401);
  assert.equal((await e.call('admin', 'PATCH', `/users/${e.users.admin}`, { active: false })).status, 409);
});
test('entradas hostiles no llegan al SQL', async () => {
  assert.deepEqual((await e.ok('admin', 'GET', `/providers?q=${encodeURIComponent("%' or 1=1 --")}`)).items, []);
  assert.equal((await e.call('admin', 'GET', "/trips/1'or'1")).status, 400);
  const p = await e.ok('admin', 'POST', '/providers', { legalName: 'X', ruc: '9', createdAt: '2000-01-01', id: 'x' }); assert.notEqual(p.id, 'x');
  assert.equal((await e.call('admin', 'PUT', '/settings/tracking', { movingIntervalS: -1 })).status, 400); assert.equal((await e.call('admin', 'PUT', '/settings/tracking', { otro: 1 })).status, 400);
});
test('editar solo cambia lo enviado y asignar guarda historial', async () => {
  await e.ok('admin', 'PATCH', `/providers/${e.prov.id}`, { phone: '021' }); const p = await e.ok('admin', 'PATCH', `/providers/${e.prov.id}`, { contact: 'Mesa' }); assert.equal(p.phone, '021'); assert.equal(p.legalName, 'Transporte Uno SA');
  assert.equal((await e.call('admin', 'POST', `/trucks/${e.a.truck.id}/assign`, { driverId: e.b.driver.id, providerId: e.prov.id })).body.error.code, 'CONDUCTOR_DE_OTRO_PROVEEDOR');
  assert.equal((await e.ok('admin', 'GET', `/trucks/${e.a.truck.id}/assignments`)).items.length, 2);
});
test('rastreador dedicado: clave, solo durante un viaje, y no se suma al teléfono', async () => {
  await e.ok('admin', 'POST', '/devices', { imei: '123456789012345', truckId: e.a.truck.id });
  const pos = (p: any, i: number, key = KEY) => e.call(null, 'POST', '/telematics/traccar', { position: { id: i, fixTime: p.deviceTime, valid: true, latitude: p.lat, longitude: p.lon, speed: 32.4, course: 90, accuracy: 0, attributes: {} }, device: { uniqueId: '123456789012345' } }, { 'x-gateway-key': key });
  const s = start(e.a, e.clock.t), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 5 });
  assert.equal((await pos(pts[0], 1, 'mala')).status, 401); assert.equal((await pos(pts[0], 1)).body.reason, 'SIN_VIAJE');
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts }));
  for (const [i, p] of pts.entries()) assert.equal((await pos(p, i)).body.stored, true);
  await e.processDirty(); const t = await e.ok('admin', 'GET', `/trips/${s.id}`); assert.ok(Math.abs(t.gpsM - 5000) < 60, `gps ${t.gpsM}`);
});
