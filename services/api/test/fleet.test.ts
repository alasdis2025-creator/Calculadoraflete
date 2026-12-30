import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fullTrip, setup } from './helpers.ts';
import type { Env } from './helpers.ts';
let e: Env; before(async () => { e = await setup(); }); after(() => e.close());
const day = (n = 0) => new Date(e.clock.t + n * 86_400_000).toISOString().slice(0, 10), H = { from: '2026-06-01', to: '2026-06-30', currency: 'PYG' };
const setPrice = (pricePerKm: string | null, validFrom = day(), as = 'admin') => e.call(as, 'POST', `/trucks/${e.a.truck.id}/price`, { pricePerKm, currency: 'PYG', validFrom });
const own = async () => (await e.ok('admin', 'GET', '/tariffs')).items.filter((t: any) => t.truckId === e.a.truck.id && t.active);

test('el precio del camión vale desde su fecha: lo anterior queda como estaba', async () => {
  await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', pricePerKm: '1000', validFrom: '2026-01-01' });
  assert.equal((await setPrice('4500')).status, 200);
  const viejo = await fullTrip(e, { km: 20 });
  assert.equal((await setPrice('6000', day(1))).status, 200);
  const list = (await own()).toSorted((a: any, b: any) => a.validFrom.localeCompare(b.validFrom));
  assert.deepEqual(list.map((t: any) => [t.pricePerKm, t.validTo]), [['4500.0000', day()], ['6000.0000', null]]);
  await e.ok('admin', 'POST', `/trips/${viejo.id}/approve`);
  const s = await e.ok('admin', 'POST', '/settlements', { providerId: e.prov.id, ...H });
  assert.equal(s.items[0].baseMinor, '90000', '20 km al precio del día en que salió'); await e.ok('admin2', 'POST', `/settlements/${s.id}/approve`);
  e.advance(86_400); await e.relogin();
  const nuevo = await fullTrip(e, { km: 10 }); await e.ok('admin', 'POST', `/trips/${nuevo.id}/approve`);
  assert.equal((await e.ok('admin', 'POST', '/settlements', { providerId: e.prov.id, ...H })).items[0].baseMinor, '60000');
  // Cambiarlo después no toca lo que ya está en un pago.
  assert.equal((await setPrice('9999')).status, 200); assert.equal((await e.ok('admin', 'GET', `/settlements/${s.id}`)).items[0].baseMinor, '90000');
});
test('dos cambios el mismo día dejan un solo precio, y sin precio propio rige el que sigue', async () => {
  await setPrice('5000'); await setPrice('5100'); await setPrice('5200', day(5)); await setPrice('5300');
  assert.deepEqual((await own()).filter((t: any) => !t.validTo).map((t: any) => t.pricePerKm), ['5300.0000']);
  await setPrice(null); assert.equal((await own()).filter((t: any) => !t.validTo || t.validTo >= day()).length, 0);
});
test('el precio no se pone para atrás, ni en cero, ni sin ser administrador', async () => {
  assert.equal((await setPrice('5000', day(-1))).body.error.code, 'FECHA'); assert.equal((await setPrice('0')).status, 400);
  for (const who of ['oper', 'fin', 'chofer']) assert.equal((await setPrice('5000', day(), who)).status, 403);
  const log = (await e.ok('admin', 'GET', '/audit')).items.filter((x: any) => x.action === 'CAMBIAR_PRECIO'); assert.ok(log.length >= 5); assert.equal(log[0].after.plate, 'AAA111');
});
test('un proveedor se arma de una vez con sus camiones y choferes ya unidos', async () => {
  const body = { provider: { legalName: 'Tres SA', ruc: '80000003-3' }, units: [{ plate: 'ccc 111', vehicleType: 'CAMION_PESADO', driverName: 'Ana' }, { plate: 'CCC222', vehicleType: 'FURGON' }, { driverName: 'Beto', driverPhone: '0981' }] };
  assert.equal((await e.call('oper', 'POST', '/providers/setup', body)).status, 403);
  const r = await e.ok('admin', 'POST', '/providers/setup', body); assert.deepEqual([r.trucks, r.drivers], [2, 2]);
  const mine = (await e.ok('admin', 'GET', '/trucks')).items.filter((t: any) => t.providerId === r.id);
  assert.deepEqual(mine.map((t: any) => [t.plate, t.driverName]), [['CCC111', 'Ana'], ['CCC222', null]]);
  await e.ok('admin', 'POST', '/providers/setup', { providerId: r.id, units: [{ plate: 'CCC333', vehicleType: 'FURGON', driverName: 'Caro' }] });
  assert.equal((await e.ok('admin', 'GET', '/providers')).items.find((p: any) => p.id === r.id).truckCount, 3);
});
test('con una chapa o un RUC repetidos no queda nada a medio cargar', async () => {
  const count = async () => (await e.db.query('select (select count(*) from providers)::int as p, (select count(*) from trucks)::int as t, (select count(*) from drivers)::int as d'))[0], was = await count();
  const go = (ruc: string, plates: string[]) => e.call('admin', 'POST', '/providers/setup', { provider: { legalName: 'X', ruc }, units: plates.map((plate, i) => ({ plate, vehicleType: 'FURGON', driverName: `C${i}` })) });
  assert.match((await go('80000009-9', ['DDD111', 'AAA111'])).body.error.message, /AAA111/); assert.match((await go('80000009-9', ['DDD111', 'ddd111'])).body.error.message, /dos veces/);
  assert.equal((await go('80000003-3', ['DDD111'])).body.error.code, 'RUC_REPETIDO'); assert.equal((await e.call('admin', 'POST', '/providers/setup', { units: [] })).status, 400);
  assert.deepEqual(await count(), was);
});
const holders = async (driverId: string) => (await e.db.query('select k.plate from truck_assignments a join trucks k on k.id = a.truck_id where a.driver_id = $1 and a.valid_to is null order by 1', [driverId])).map((r: any) => r.plate);
test('una persona maneja un solo camión: al unirla a otro suelta el anterior, con auditoría', async () => {
  const r = await e.ok('admin', 'POST', '/providers/setup', { provider: { legalName: 'Uno SA', ruc: '80000011-1' }, units: [{ plate: 'EEE111', vehicleType: 'FURGON', driverName: 'Dora' }, { plate: 'EEE222', vehicleType: 'FURGON', driverName: 'Elio' }] });
  const trucks = (await e.ok('admin', 'GET', '/trucks')).items.filter((t: any) => t.providerId === r.id), [a, b] = [trucks.find((t: any) => t.plate === 'EEE111'), trucks.find((t: any) => t.plate === 'EEE222')], dora = a.driverId;
  await e.ok('admin', 'POST', `/trucks/${b.id}/assign`, { driverId: dora, providerId: r.id });
  assert.deepEqual(await holders(dora), ['EEE222']); assert.deepEqual(await holders(b.driverId), []);
  const log = (await e.ok('admin', 'GET', '/audit')).items.filter((x: any) => x.action === 'ASIGNAR' && x.entityId === a.id); assert.equal(log[0].before.driverId, dora); assert.equal(log[0].after.driverId, null);
  // Aunque el camión esté fuera de uso.
  await e.ok('admin', 'PATCH', `/trucks/${b.id}`, { status: 'INACTIVO' }); await e.ok('admin', 'POST', `/trucks/${a.id}/assign`, { driverId: dora, providerId: r.id }); assert.deepEqual(await holders(dora), ['EEE111']);
  await e.ok('admin', 'PATCH', `/drivers/${dora}`, { phone: '0981' }); assert.deepEqual(await holders(dora), ['EEE111'], 'editar otro dato no lo suelta');
  await e.ok('admin', 'PATCH', `/drivers/${dora}`, { providerId: e.prov.id }); assert.deepEqual(await holders(dora), [], 'en otra empresa deja el camión');
});
test('no se carga dos veces al mismo chofer ni se agrega a un proveedor inactivo', async () => {
  const r = await e.ok('admin', 'POST', '/providers/setup', { provider: { legalName: 'Dos SA', ruc: '80000012-0' }, units: [{ driverName: 'Fede' }] }), add = (...names: string[]) => e.call('admin', 'POST', '/providers/setup', { providerId: r.id, units: names.map((driverName) => ({ driverName })) });
  assert.equal((await add('Gino', 'gino')).body.error.code, 'CHOFER_REPETIDO'); assert.match((await add('FEDE')).body.error.message, /ya es chofer/);
  await e.ok('admin', 'PATCH', `/providers/${r.id}`, { active: false }); assert.equal((await add('Hugo')).body.error.code, 'PROVEEDOR_INACTIVO');
});
test('cambiar el precio deja registrado cada precio que cerró o anuló', async () => {
  await setPrice('4500'); await setPrice('7000', day(10)); await setPrice('4600', day(2));
  const log = (await e.ok('admin', 'GET', '/audit')).items; const off = log.find((x: any) => x.action === 'ANULAR_TARIFA'), cut = log.find((x: any) => x.action === 'CERRAR_TARIFA');
  assert.equal(off.before.pricePerKm, '7000.0000'); assert.equal(off.before.validFrom, day(10)); assert.equal(off.after.active, false); assert.equal(cut.before.pricePerKm, '4500.0000'); assert.equal(cut.after.validTo, day(1));
});
test('Finanzas ya no se asigna; las cuentas que lo tenían siguen y se pueden cambiar', async () => {
  const user = (role: string, username: string) => e.call('admin', 'POST', '/users', { username, fullName: username, role, password: 'clave-de-prueba-1' });
  assert.equal((await user('FINANZAS', 'nueva')).status, 400); assert.equal((await user('OPERADOR', 'nueva')).status, 201);
  assert.equal((await e.call('fin', 'GET', '/auth/me')).status, 200); assert.equal((await e.call('admin', 'PATCH', `/users/${e.users['oper']}`, { role: 'FINANZAS' })).status, 400);
  assert.equal((await e.ok('admin', 'PATCH', `/users/${e.users['fin']}`, { fullName: 'Otro nombre' })).role, 'FINANZAS'); assert.equal((await e.ok('admin', 'PATCH', `/users/${e.users['fin']}`, { role: 'OPERADOR' })).role, 'OPERADOR');
});
