import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { batch, drive, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';
let e: Env; const why = 'el teléfono se rompió en ruta';
before(async () => { e = await setup(); await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', validFrom: '2026-01-01', pricePerKm: '4500' }); }); after(() => e.close());
const iso = (ms: number) => new Date(ms).toISOString();
/** Sale y maneja `km`; el cierre del teléfono nunca llega. */
async function lost(odo: number, km = 10) {
  const s = start(e.a, e.clock.t, odo), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km });
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 60_000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts })); await e.processDirty();
  return { id: s.id, pts, end: e.clock.t };
}

test('la oficina cierra: queda en revisión, sin km decididos, y el camión puede salir de nuevo', async () => {
  const { id, end } = await lost(1000), body = { finishedAt: iso(end), odometerEndKm: 1010, reason: why };
  assert.equal((await e.call('fin', 'POST', `/trips/${id}/close`, body)).status, 403);
  for (const [b, code] of [[{ reason: 'corto' }, 'DATO_INVALIDO'], [{ finishedAt: iso(end + 3_600_000) }, 'FECHA'], [{ finishedAt: '2026-01-01T00:00:00Z' }, 'FECHA'], [{ odometerEndKm: 999 }, 'ODOMETRO']] as const) assert.equal((await e.call('oper', 'POST', `/trips/${id}/close`, { ...body, ...b })).body.error.code, code);
  const t = await e.ok('oper', 'POST', `/trips/${id}/close`, body);
  // GPS y odómetro coinciden, pero falta saber si el teléfono tenía más: decide una persona.
  assert.deepEqual([t.status, t.recognizedM, t.closedByName, t.closeReason], ['EN_REVISION', null, 'oper', why]); assert.ok(t.reviewReasons.includes('CERRADO_DESDE_LA_OFICINA')); assert.ok(Math.abs(t.gpsM - 10_000) < 50);
  assert.equal((await e.call('oper', 'POST', `/trips/${id}/close`, body)).body.error.code, 'ESTADO');
  assert.equal((await e.call('admin', 'POST', `/trips/${id}/approve`)).body.error.code, 'SIN_KM');
  assert.equal((await e.ok('oper', 'GET', '/live')).items.find((x: any) => x.truckId === e.a.truck.id).tripId, null);
  assert.equal((await e.ok('chofer', 'GET', '/driver/bootstrap')).activeTrip, null);
  assert.equal((await e.ok('admin', 'GET', `/audit?entity=trips&entityId=${id}`)).items.filter((a: any) => a.action === 'CERRAR_VIAJE').length, 1);
  e.advance(60); const next = await lost(1010); assert.equal((await e.ok('admin', 'GET', `/trips/${next.id}`)).conflictWith, null);
  await e.ok('oper', 'POST', `/trips/${next.id}/close`, { finishedAt: iso(next.end), odometerEndKm: null, reason: why });
});

test('el teléfono aparece después: su cierre reemplaza al de la oficina y no se pierde ningún punto', async () => {
  e.advance(600); const { id, pts, end } = await lost(1100);
  await e.ok('oper', 'POST', `/trips/${id}/close`, { finishedAt: iso(end), odometerEndKm: null, reason: why });
  const rest = drive({ tripId: id, truckId: e.a.truck.id, startMs: Date.parse(pts.at(-1)!.deviceTime) + 10_000, km: 5, seq0: pts.length + 1, lon0: pts.at(-1)!.lon + 0.0016 });
  e.clock.t = Date.parse(rest.at(-1)!.deviceTime) + 60_000;
  assert.equal((await e.ok('chofer', 'POST', '/sync', batch({ points: rest }))).acked.points.length, rest.length);
  await e.processDirty(); assert.ok((await e.ok('admin', 'GET', `/trips/${id}`)).gpsM < 11_500, 'lo posterior al cierre no suma todavía');
  const f = { tripId: id, finishedAt: rest.at(-1)!.deviceTime, odometerEndKm: 1115, notes: null, lastSeq: pts.length + rest.length };
  for (let n = 0; n < 2; n++) assert.deepEqual((await e.ok('chofer', 'POST', '/sync', batch({ finishes: [f] }))).acked.finishes, [id]);
  await e.processDirty(); const t = await e.ok('admin', 'GET', `/trips/${id}`);
  assert.deepEqual([t.status, t.recognizedM, t.odometerEndKm], ['FINALIZADO', 15_000, 1115]); assert.ok(Math.abs(t.gpsM - 15_160) < 100, String(t.gpsM));
  assert.equal((await e.ok('admin', 'GET', `/audit?entity=trips&entityId=${id}`)).items.filter((a: any) => a.action === 'CIERRE_TARDIO_DEL_TELEFONO').length, 1);
});

test('si una persona ya decidió los km, el cierre tardío no los toca y queda en la auditoría', async () => {
  e.advance(600); const { id, end } = await lost(1200);
  await e.ok('oper', 'POST', `/trips/${id}/close`, { finishedAt: iso(end), odometerEndKm: null, reason: why });
  await e.ok('admin', 'POST', `/trips/${id}/adjust-km`, { correctedM: 10_000, reason: 'según el GPS recibido' }); await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const f = { tripId: id, finishedAt: iso(end), odometerEndKm: 1300, notes: null, lastSeq: 9999 };
  for (let n = 0; n < 2; n++) assert.deepEqual((await e.ok('chofer', 'POST', '/sync', batch({ finishes: [f] }))).acked.finishes, [id]);
  await e.processDirty(); const t = await e.ok('admin', 'GET', `/trips/${id}`); assert.deepEqual([t.status, t.recognizedM, t.odometerEndKm], ['APROBADO', 10_000, null]);
  const log = (await e.ok('admin', 'GET', `/audit?entity=trips&entityId=${id}`)).items.filter((a: any) => a.action === 'CIERRE_TARDIO_NO_APLICADO'); assert.equal(log.length, 1); assert.equal(log[0].after.odometerEndKm, 1300);
});
