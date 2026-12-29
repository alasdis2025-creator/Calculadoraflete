// Ajustes del proveedor: actualiza lo suyo y nada que cambie cuánto se paga.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, token: string, spare: any;
const as = (method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${token}` });
const ok = async (method: string, url: string, body?: unknown) => { const r = await as(method, url, body); assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const fails = async (method: string, url: string, body: unknown, status: number, code?: string) => { const r = await as(method, url, body); assert.equal(r.status, status, JSON.stringify(r.body)); if (code) assert.equal(r.body.error.code, code); };
before(async () => {
  e = await setup();
  await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Transporte Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS });
  token = (await e.call(null, 'POST', '/auth/login', { username: 'uno', password: PASS })).body.token;
  spare = await e.ok('admin', 'POST', '/drivers', { fullName: 'Segundo chofer', providerId: e.prov.id });
});
after(() => e.close());

test('ve solo lo suyo, y los demás roles no entran', async () => {
  const a = await ok('GET', '/account');
  assert.equal(a.provider.legalName, 'Transporte Uno SA'); assert.deepEqual(a.trucks.map((t: any) => t.plate), ['AAA111']); assert.deepEqual(a.drivers.map((d: any) => d.fullName), ['Conductor AAA111', 'Segundo chofer']);
  assert.ok(!('paymentTerms' in a.provider) && !('notes' in a.provider), 'las notas internas quedan en la oficina');
  for (const u of ['admin', 'oper', 'fin', 'chofer']) assert.equal((await e.call(u, 'GET', '/account')).status, 403);
});
test('actualiza su camión y queda en la auditoría', async () => {
  const t = await ok('PATCH', `/account/trucks/${e.a.truck.id}`, { size: 'ABIERTO', brand: 'Volvo', model: ' FH ', year: 2019, capacityKg: 12000, driverId: spare.id });
  assert.deepEqual([t.size, t.brand, t.model, t.year, t.capacityKg, t.driverName], ['ABIERTO', 'Volvo', 'FH', 2019, 12000, 'Segundo chofer']);
  assert.equal(t.vehicleType, 'CAMION_MEDIANO'); assert.equal(t.odometerRefKm, 1000);
  const [log] = (await e.ok('admin', 'GET', `/audit?entity=trucks&entityId=${e.a.truck.id}`)).items; assert.equal(log.userName, 'Transporte Uno'); assert.equal(log.after.brand, 'Volvo'); assert.equal(log.before.brand, null);
  const past = (await e.ok('admin', 'GET', `/trucks/${e.a.truck.id}/assignments`)).items; assert.equal(past.filter((x: any) => !x.validTo).length, 1); assert.ok(past.length >= 2, 'el historial no se pisa');
  assert.equal((await ok('PATCH', `/account/trucks/${e.a.truck.id}`, { brand: '' })).brand, null);
});
test('no puede tocar lo que define el pago, ni lo ajeno', async () => {
  const own = `/account/trucks/${e.a.truck.id}`;
  for (const b of [{ vehicleType: 'TRACTO' }, { odometerRefKm: 1 }, { plate: 'ZZZ999' }, { providerId: e.prov2.id }, { status: 'INACTIVO' }]) await fails('PATCH', own, b, 400, 'DATO_INVALIDO');
  await fails('PATCH', `/account/trucks/${e.b.truck.id}`, { brand: 'X' }, 404); await fails('PATCH', `/account/drivers/${e.b.driver.id}`, { phone: '1' }, 404);
  await fails('PATCH', own, { driverId: e.b.driver.id }, 404); await fails('PATCH', '/account', { legalName: 'Otro' }, 400); await fails('PATCH', '/account', { paymentTerms: '1 día' }, 400);
  await fails('PATCH', `/trucks/${e.a.truck.id}`, { brand: 'X' }, 403);
});
test('en viaje no pasa a mantenimiento ni cambia de conductor; con salida programada, avisa', async () => {
  const own = `/account/trucks/${e.a.truck.id}`, { trip } = await ok('POST', '/trips/start', { deviceId: 'telefono-a', truckId: e.a.truck.id, driverId: spare.id, lat: -25.3, lon: -57.5 });
  await fails('PATCH', own, { status: 'MANTENIMIENTO' }, 409, 'EN_VIAJE'); await fails('PATCH', own, { driverId: null }, 409, 'EN_VIAJE');
  await ok('PATCH', own, { model: 'FM' });
  e.advance(120); await ok('POST', `/trips/${trip.id}/finish`, { deviceId: 'telefono-a', finishedAt: new Date(e.clock.t).toISOString() });
  const plan = await e.ok('admin', 'POST', '/trips', { truckId: e.a.truck.id, driverId: spare.id, scheduledFor: new Date(e.clock.t + 3600_000).toISOString() });
  await fails('PATCH', own, { status: 'MANTENIMIENTO' }, 409, 'CON_SALIDA');
  await e.ok('admin', 'POST', `/trips/${plan.id}/void`, { reason: 'Prueba de mantenimiento' });
  assert.equal((await ok('PATCH', own, { status: 'MANTENIMIENTO' })).status, 'MANTENIMIENTO');
  assert.ok(!(await ok('GET', '/trips/start-options?deviceId=telefono-a')).trucks.some((t: any) => t.id === e.a.truck.id), 'no se ofrece para salir');
  await ok('PATCH', own, { status: 'ACTIVO' });
  await e.ok('admin', 'PATCH', `/trucks/${e.a.truck.id}`, { status: 'INACTIVO' }); await fails('PATCH', own, { status: 'ACTIVO' }, 404);
});
test('actualiza su contacto y el teléfono de sus conductores', async () => {
  assert.equal((await ok('PATCH', `/account/drivers/${spare.id}`, { phone: '0981 000 000' })).phone, '0981 000 000');
  const p = await ok('PATCH', '/account', { contact: 'María', phone: '021 000', email: '' }); assert.deepEqual([p.contact, p.phone, p.email], ['María', '021 000', null]);
  await fails('PATCH', '/account', { email: 'no-es-correo' }, 400);
});
