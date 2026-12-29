// Reportes de viajes terminados y sus PDF.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { passesOf } from '../src/reports.ts';
import { fullTrip, PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, one: any, two: any, token: string;
const mine = (method: string, url: string, body?: unknown) => e.call(null, method, url, body, { authorization: `Bearer ${token}` });
const isPdf = (r: { status: number; raw: Buffer }) => { assert.equal(r.status, 200); assert.equal(r.raw.subarray(0, 5).toString(), '%PDF-'); assert.ok(r.raw.length > 1500); };
before(async () => {
  e = await setup();
  await e.ok('admin', 'POST', '/users', { username: 'uno', fullName: 'Transporte Uno', role: 'PROVEEDOR', providerId: e.prov.id, password: PASS });
  token = (await e.call(null, 'POST', '/auth/login', { username: 'uno', password: PASS })).body.token;
  await e.ok('admin', 'POST', '/tariffs', { level: 'PROVEEDOR', providerId: e.prov.id, currency: 'PYG', pricePerKm: '5000', validFrom: '2026-01-01' });
  one = await fullTrip(e, { km: 20 }); two = await fullTrip(e, { km: 10, who: 'b' });
  await e.relogin();
});
after(() => e.close());

test('el administrador ve toda la flota con km y precio, y puede filtrar', async () => {
  const r = await e.ok('admin', 'GET', '/reports/trips?from=2026-06-01&to=2026-06-30');
  assert.deepEqual(r.items.map((t: any) => t.id).sort(), [one.id, two.id].sort());
  const t = r.items.find((x: any) => x.id === one.id);
  assert.equal(t.price.totalMinor, '100000'); assert.equal(t.price.final, false);
  assert.equal(r.items.find((x: any) => x.id === two.id).note, 'Sin tarifa');
  assert.deepEqual(r.totals.amountMinor, { PYG: '100000', USD: '0' }); assert.equal(r.totals.unpriced, 1); assert.equal(r.totals.distanceM, 30_000);
  assert.equal((await e.ok('admin', 'GET', `/reports/trips?providerId=${e.prov2.id}`)).items.length, 1);
  assert.equal((await e.ok('admin', 'GET', '/reports/trips?to=2026-01-01')).items.length, 0);
});
test('el proveedor solo ve lo suyo, aunque pida lo de otro', async () => {
  const r = (await mine('GET', `/reports/trips?providerId=${e.prov2.id}`)).body;
  assert.deepEqual(r.items.map((t: any) => t.id), [one.id]); assert.equal(r.items[0].price.totalMinor, '100000');
  assert.equal((await mine('POST', `/reports/trips/${two.id}/pdf`, {})).status, 404);
  isPdf(await mine('POST', `/reports/trips/${one.id}/pdf`, {})); isPdf(await mine('GET', '/reports/trips.pdf'));
});
test('el operador no ve importes', async () => {
  const r = await e.ok('oper', 'GET', '/reports/trips');
  assert.equal(r.prices, false); assert.ok(r.items.every((t: any) => t.price === null)); assert.equal(r.totals.amountMinor.PYG, '0');
  isPdf(await e.call('oper', 'GET', '/reports/trips.pdf'));
});
test('el importe ya fijado manda sobre la tarifa', async () => {
  await e.ok('admin', 'POST', `/trips/${one.id}/approve`);
  const s = await e.ok('admin', 'POST', '/settlements', { providerId: e.prov.id, from: '2026-06-01', to: '2026-06-30', currency: 'PYG' });
  await e.ok('admin2', 'POST', `/settlements/${s.id}/approve`);
  const t = (await mine('GET', '/reports/trips')).body.items[0];
  assert.equal(t.price.final, true); assert.equal(t.price.totalMinor, '100000');
});
test('el PDF lista salida, ciudades en orden y llegada, sin repetir las puntas', () => {
  const t = { originName: 'Depósito', destinationName: null, startedAt: '2026-06-10T11:31:00Z', finishedAt: '2026-06-10T13:38:00Z' }, at = Date.parse('2026-06-10T12:15:00Z');
  const city = (name: string, atM: number) => ({ name, detail: '', atM, at });
  const r = passesOf(t, { distanceM: 100_000, items: [city('San Lorenzo', 900), city('Ypacaraí', 24_000), city('Caacupé', 41_000), city('Coronel Oviedo', 99_500)] });
  assert.deepEqual(r.map((p) => [p.name, p.m]), [['Depósito', 0], ['Ypacaraí', 24_000], ['Caacupé', 41_000], ['Llegada', 100_000]]);
  assert.equal(r[1]!.at, '09:15');
  // Finanzas no ve por dónde anduvo: solo las puntas, sin km de paso.
  assert.deepEqual(passesOf(t, null).map((p) => [p.name, p.m]), [['Depósito', null], ['Llegada', null]]);
});
test('un viaje a revisar no sale en la lista, solo se cuenta', async () => {
  const before = await e.ok('admin', 'GET', '/reports/trips'), odd = await fullTrip(e, { km: 20, odoKm: 60 });
  await e.relogin();
  assert.equal((await e.ok('admin', 'GET', `/trips/${odd.id}`)).status, 'EN_REVISION');
  const r = await e.ok('admin', 'GET', '/reports/trips');
  assert.equal(r.review, before.review + 1); assert.deepEqual(r.items.map((t: any) => t.id), before.items.map((t: any) => t.id)); assert.deepEqual(r.totals, before.totals);
  isPdf(await e.call('admin', 'GET', '/reports/trips.pdf'));
});
test('la foto del mapa tiene que ser un JPEG, y un viaje en curso no tiene reporte', async () => {
  assert.equal((await mine('POST', `/reports/trips/${one.id}/pdf`, { map: Buffer.from('<svg/>').toString('base64') })).status, 400);
  assert.equal((await mine('POST', `/reports/trips/${one.id}/pdf`, { map: Buffer.from([0xff, 0xd8, 0xff, 1, 2]).toString('base64') })).status, 400);
  const planned = await e.ok('admin', 'POST', '/trips', { truckId: e.a.truck.id, driverId: e.a.driver.id, scheduledFor: '2026-07-01T10:00:00Z' });
  assert.equal((await e.call('admin', 'POST', `/reports/trips/${planned.id}/pdf`, {})).status, 409);
});
