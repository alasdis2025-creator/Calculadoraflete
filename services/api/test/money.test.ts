import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import ExcelJS from 'exceljs';
import { fullTrip, setup } from './helpers.ts';
import type { Env } from './helpers.ts';
let e: Env; const H = { from: '2026-06-01', to: '2026-06-30', currency: 'PYG' };
before(async () => { e = await setup(); }); after(() => e.close());
const tariff = (b: object) => e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', validFrom: '2026-01-01', ...b });

test('circuito completo: aprobar, liquidar, pagar; el cambio de tarifa no toca lo liquidado', async () => {
  const { id } = await fullTrip(e, { km: 20 });
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/approve`)).body.error.code, 'SIN_TARIFA');
  const gen = await tariff({ pricePerKm: '4500' }); await tariff({ pricePerKm: '5200.5', providerId: e.prov.id });
  await e.ok('fin', 'POST', `/trips/${id}/extras`, { kind: 'PEAJE', amountMinor: '30000', currency: 'PYG', reason: 'Peaje Ypacaraí' });
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const s = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov.id, ...H });
  // 20 km × 5.200,5 = 104.010; + 30.000 de peaje
  assert.equal(s.items[0].baseMinor, '104010'); assert.equal(s.totalMinor, '134010'); assert.equal(s.items[0].tariffLevel, 'PROVEEDOR'); assert.equal(s.status, 'BORRADOR');
  assert.equal((await e.call('fin', 'POST', '/settlements', { providerId: e.prov.id, ...H })).body.error.code, 'SIN_VIAJES');
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/void`, { reason: 'no corresponde este viaje' })).body.error.code, 'EN_LIQUIDACION');
  assert.equal((await e.call('fin', 'POST', `/settlements/${s.id}/pay`, { paidOn: '2026-06-30', method: 'Transferencia', reference: '1' })).status, 409);
  // Resumen por pasos: el pago va pasando de uno a otro, y lo pagado cuenta solo en su mes.
  const steps = async (month: string) => (await e.ok('fin', 'GET', `/settlements/summary?month=${month}`)).items;
  const step = (status: string) => [{ status, currency: 'PYG', count: 1, totalMinor: '134010' }];
  assert.deepEqual(await steps('2026-06'), step('BORRADOR'));
  assert.equal((await e.call('oper', 'GET', '/settlements/summary?month=2026-06')).status, 403);
  await e.ok('admin', 'POST', `/settlements/${s.id}/approve`);
  assert.deepEqual(await steps('2026-06'), step('APROBADA'));
  assert.equal((await e.ok('admin', 'GET', `/trips/${id}`)).status, 'LIQUIDADO');
  // Tarifa nueva después de aprobar
  const old = (await e.ok('admin', 'GET', '/tariffs')).items.find((t: any) => t.providerId === e.prov.id);
  await e.ok('admin', 'POST', `/tariffs/${old.id}/close`, { validTo: '2026-06-30' }); await tariff({ pricePerKm: '9999', providerId: e.prov.id, validFrom: '2026-07-01' });
  assert.equal((await e.ok('fin', 'GET', `/settlements/${s.id}`)).totalMinor, '134010');
  const paid = await e.ok('fin', 'POST', `/settlements/${s.id}/pay`, { paidOn: '2026-06-30', method: 'Transferencia', reference: 'TRX-1' });
  assert.equal(paid.status, 'PAGADA'); assert.equal(paid.payment.amountMinor, '134010');
  assert.deepEqual(await steps('2026-06'), step('PAGADA')); assert.deepEqual(await steps('2026-07'), []);
  assert.equal((await e.ok('fin', 'GET', '/settlements?paidIn=2026-06')).items.length, 1); assert.equal((await e.ok('fin', 'GET', '/settlements?paidIn=2026-07')).items.length, 0);
  assert.equal((await e.call('admin', 'POST', `/settlements/${s.id}/void`, { reason: 'intento después de pagar' })).status, 409);
  assert.ok(gen.id);

  const x = await e.call('fin', 'GET', `/settlements/${s.id}/export.xlsx`), wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.raw as any);
  const last = wb.worksheets[0]!.lastRow!; assert.equal(last.getCell(13).value, 134010);
  const pdf = await e.call('fin', 'GET', `/settlements/${s.id}/export.pdf`); assert.equal(pdf.raw.subarray(0, 5).toString(), '%PDF-');
  const m = await e.ok('fin', 'GET', '/reports/monthly?month=2026-06'); assert.equal(m.items[0].paidMinor.PYG, '134010'); assert.equal(m.items[0].recognizedM, 20_000);
});

test('la base rechaza tocar lo congelado aunque se saltee la API', async () => {
  const q = (s: string) => e.db.query(s);
  await assert.rejects(q('update settlement_items set total_minor = 1, base_minor = 1, extras_minor = 0'), /INMUTABLE/);
  await assert.rejects(q('delete from settlement_items'), /INMUTABLE/); await assert.rejects(q('delete from settlements'), /INMUTABLE/);
  await assert.rejects(q(`update settlements set status = 'BORRADOR'`), /INMUTABLE/);
  await assert.rejects(q('update tariffs set price_per_km = 1'), /INMUTABLE/); await assert.rejects(q('update audit_log set action = null'), /INMUTABLE/);
  await assert.rejects(q('delete from payments'), /INMUTABLE/); await assert.rejects(q('update trips set recognized_m = 1'), /INMUTABLE/);
  await assert.rejects(q('update gps_points set lat = 0'), /INMUTABLE/);
});

test('ajuste de km: motivo, valor anterior y auditoría; sin ajuste no se aprueba', async () => {
  const { id } = await fullTrip(e, { km: 20, odoKm: 40, odo0: 2000 });
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/approve`)).body.error.code, 'SIN_KM');
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/adjust-km`, { correctedM: 21000, reason: 'corto' })).status, 400);
  assert.equal((await e.call('oper', 'POST', `/trips/${id}/adjust-km`, { correctedM: 21000, reason: 'odómetro mal cargado' })).status, 403);
  await assert.rejects(e.db.query(`update trips set recognized_m = 21000, recognized_source = 'AJUSTE' where id = $1`, [id]), /AUDITORIA/);
  await e.ok('admin', 'POST', `/trips/${id}/adjust-km`, { correctedM: 21000, reason: 'odómetro mal cargado' });
  e.advance(5);
  const t = await e.ok('admin', 'POST', `/trips/${id}/adjust-km`, { correctedM: 20500, reason: 'corrección con el GPS' });
  assert.deepEqual(t.adjustments.map((a: any) => [a.previousM, a.correctedM]), [[null, 21000], [21000, 20500]]);
  // Un recálculo posterior no pisa lo que decidió una persona
  await e.db.query('update trips set dirty = true where id = $1', [id]); await e.processDirty();
  assert.equal((await e.ok('admin', 'GET', `/trips/${id}`)).recognizedM, 20500);
  assert.equal((await e.ok('admin', 'GET', `/audit?entity=trips&entityId=${id}`)).items.filter((a: any) => a.action === 'AJUSTAR_KM').length, 2);
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/adjust-km`, { correctedM: 1, reason: 'después de aprobar' })).status, 409);
});

test('separación de funciones y anulación devuelve el viaje', async () => {
  const s = await e.ok('admin', 'POST', '/settlements', { providerId: e.prov.id, ...H });
  assert.equal((await e.call('admin', 'POST', `/settlements/${s.id}/approve`)).body.error.code, 'MISMA_PERSONA');
  await e.ok('admin2', 'POST', `/settlements/${s.id}/approve`);
  await e.ok('admin', 'POST', `/settlements/${s.id}/void`, { reason: 'período equivocado' });
  assert.equal((await e.ok('admin', 'GET', `/trips/${s.items[0].tripId}`)).status, 'APROBADO');
  const again = await e.ok('admin', 'POST', '/settlements', { providerId: e.prov.id, ...H }); assert.equal(again.totalMinor, s.totalMinor);
});

test('ajuste que deja el total negativo se rechaza indicando el viaje', async () => {
  await tariff({ pricePerKm: '100', truckId: e.b.truck.id });
  const { id, trip } = await fullTrip(e, { who: 'b', km: 10 });
  await e.ok('fin', 'POST', `/trips/${id}/extras`, { kind: 'AJUSTE', amountMinor: '-5000', currency: 'PYG', reason: 'Faltante de carga' }); await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const r = await e.call('fin', 'POST', '/settlements', { providerId: e.prov2.id, ...H });
  assert.equal(r.body.error.code, 'TOTAL_NEGATIVO'); assert.match(r.body.error.message, new RegExp(trip.code));
});
test('dos tarifas iguales superpuestas no se pueden crear', async () => { assert.equal((await e.call('admin', 'POST', '/tariffs', { pricePerKm: '1', currency: 'PYG', validFrom: '2026-02-01' })).body.error.code, 'TARIFA_SUPERPUESTA'); });

test('precio fijo por viaje: se aprueba sin reconocer km y queda congelado en la línea', async () => {
  const t2 = (b: object) => e.call('admin', 'POST', '/tariffs', { currency: 'PYG', validFrom: '2026-01-01', ...b });
  const prov = await e.ok('admin', 'POST', '/providers', { legalName: 'Fletes Fijos SA', ruc: '80000009-9' });
  for (const b of [{}, { pricePerKm: '1', fixedMinor: '1' }, { fixedMinor: '0' }, { fixedMinor: '1.5' }]) assert.equal((await t2({ providerId: prov.id, ...b })).status, 400);
  assert.equal((await t2({ providerId: prov.id, fixedMinor: '600000' })).body.fixedMinor, '600000');
  assert.equal((await t2({ providerId: prov.id, pricePerKm: '5000' })).body.error.code, 'TARIFA_SUPERPUESTA');
  await assert.rejects(e.db.query('update tariffs set fixed_minor = 1 where fixed_minor is not null'), /INMUTABLE/);
  await e.ok('admin', 'POST', `/trucks/${e.a.truck.id}/assign`, { driverId: null, providerId: prov.id });
  await e.ok('admin', 'PATCH', `/drivers/${e.a.driver.id}`, { providerId: prov.id });
  await e.ok('admin', 'POST', `/trucks/${e.a.truck.id}/assign`, { driverId: e.a.driver.id, providerId: prov.id });
  e.advance(60);
  // GPS y odómetro no coinciden: por km habría que reconocerlos antes de aprobar.
  const { id, trip } = await fullTrip(e, { km: 10, odoKm: 60 });
  assert.equal(trip.recognizedM, null); assert.equal(trip.status, 'EN_REVISION');
  await e.ok('fin', 'POST', `/trips/${id}/extras`, { kind: 'PEAJE', amountMinor: '30000', currency: 'PYG', reason: 'Peaje ida' });
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const est = (await e.ok('fin', 'GET', '/dashboard')).estimatedMinor.PYG; assert.equal(est, '626000'); // 600.000 + 30.000, menos los 4.000 del viaje con ajuste negativo
  const s = await e.ok('fin', 'POST', '/settlements', { providerId: prov.id, ...H }), i = s.items[0];
  assert.deepEqual([s.totalMinor, i.baseMinor, i.fixedMinor, i.pricePerKm, i.recognizedM], ['630000', '600000', '600000', null, null]);
  await assert.rejects(e.db.query('update settlement_items set fixed_minor = 1, base_minor = 1, total_minor = 30001 where fixed_minor is not null'), /INMUTABLE/);
  const x = await e.call('fin', 'GET', `/settlements/${s.id}/export.xlsx`), wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.raw as any);
  const row = wb.worksheets[0]!.getRow(8); assert.deepEqual([row.getCell(8).value, row.getCell(9).value, row.getCell(10).value, row.getCell(13).value], ['—', 'Por viaje', 600000, 630000]);
  assert.equal((await e.call('fin', 'GET', `/settlements/${s.id}/export.pdf`)).raw.subarray(0, 5).toString(), '%PDF-');
});
