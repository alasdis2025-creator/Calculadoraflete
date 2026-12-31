// Forma de trabajo de fábrica: los km salen solo del GPS.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { batch, drive, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env;
before(async () => { e = await setup(null, {}, false); await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', validFrom: '2026-01-01', pricePerKm: '4500' }); });
after(() => e.close());

/** Un viaje sin odómetro. `lateS`: el GPS recién aparece tanto después de salir. */
async function trip(o: { km?: number; lateS?: number; skip?: [number, number] } = {}) {
  await e.relogin();
  const t0 = e.clock.t, s = { ...start(e.a, t0), odometerStartKm: null }, all = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0 + (o.lateS ?? 0) * 1000, km: o.km ?? 30 });
  const pts = o.skip ? all.filter((_, i) => i < o.skip![0] || i > o.skip![1]).map((p, i) => ({ ...p, seq: i + 1 })) : all;
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  const end = { tripId: s.id, finishedAt: new Date(e.clock.t).toISOString(), odometerEndKm: null, notes: null, lastSeq: pts.length };
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts }));
  const ack = await e.ok('chofer', 'POST', '/sync', batch({ finishes: [end] }));
  assert.deepEqual(ack.rejected ?? [], []); await e.processDirty(); e.advance(60);
  return { id: s.id, end, t: await e.ok('admin', 'GET', `/trips/${s.id}`) };
}
const alerts = async (id: string) => e.db.query(`select detail, resolved_at from alerts where kind = 'KM_INCONSISTENTE' and trip_id = $1`, [id]);

test('el sistema avisa a la app y al panel que no se usa odómetro', async () => {
  assert.equal((await e.ok('chofer', 'GET', '/driver/bootstrap')).odometer, false);
  assert.equal((await e.call(null, 'POST', '/auth/login', { username: 'oper', password: 'clave-de-prueba-1' })).body.user.odometer, false);
});
test('un viaje con buena señal queda reconocido por GPS, sin revisar', async () => {
  const { t, id, end } = await trip();
  assert.equal(t.status, 'FINALIZADO'); assert.equal(t.recognizedM, t.gpsM); assert.ok(Math.abs(t.recognizedM - 30_000) < 300); assert.deepEqual(t.reviewReasons, []);
  assert.deepEqual(await alerts(id), []);
  // El teléfono no recibió la respuesta y manda el cierre otra vez.
  const again = await e.ok('chofer', 'POST', '/sync', batch({ finishes: [end] })); assert.deepEqual(again.acked.finishes, [id]);
});
test('salir sin GPS también es señal que falta: no se dan por buenos los km', async () => {
  const { t } = await trip({ lateS: 1200 });
  assert.equal(t.status, 'EN_REVISION'); assert.equal(t.recognizedM, null); assert.deepEqual(t.reviewReasons, ['COBERTURA_BAJA']); assert.ok(Number(t.coverage) < 0.7, String(t.coverage));
});
test('un corte largo va a revisar, no suma la línea recta y la oficina decide los km', async () => {
  const { t, id } = await trip({ skip: [60, 110] });
  assert.equal(t.recognizedM, null); assert.ok(t.gpsM < 22_500, `midió ${t.gpsM}`); assert.equal((await alerts(id)).length, 1);
});
test('encender y apagar el odómetro mide de nuevo lo pendiente; lo reconocido y lo aprobado no cambia', async () => {
  const good = await trip(), bad = await trip({ skip: [60, 110] });
  await e.ok('admin', 'POST', `/trips/${good.id}/approve`, {});
  assert.equal((await e.call('admin', 'PUT', '/settings/validation', { useOdometer: 'si' })).status, 400);
  await e.ok('admin', 'PUT', '/settings/validation', { useOdometer: true }); await e.processDirty();
  assert.ok((await e.ok('admin', 'GET', `/trips/${bad.id}`)).reviewReasons.includes('ODOMETRO_FALTANTE'));
  await e.ok('admin', 'PUT', '/settings/validation', { useOdometer: false }); await e.processDirty();
  assert.deepEqual((await e.ok('admin', 'GET', `/trips/${bad.id}`)).reviewReasons, ['COBERTURA_BAJA']);
  const g = await e.ok('admin', 'GET', `/trips/${good.id}`); assert.equal(g.status, 'APROBADO'); assert.equal(g.recognizedM, good.t.recognizedM);
});
test('lo que esperaba por el odómetro se resuelve solo al pasar a GPS, y su aviso se cierra', async () => {
  await e.ok('admin', 'PUT', '/settings/validation', { useOdometer: true });
  const { t, id } = await trip(); assert.equal(t.status, 'EN_REVISION'); assert.equal((await alerts(id))[0]!.resolved_at, null);
  await e.ok('admin', 'PUT', '/settings/validation', { useOdometer: false }); await e.processDirty();
  const now = await e.ok('admin', 'GET', `/trips/${id}`); assert.equal(now.status, 'FINALIZADO'); assert.equal(now.recognizedM, now.gpsM);
  assert.ok((await alerts(id))[0]!.resolved_at);
});
test('el pago y su reporte salen sin odómetro', async () => {
  const { id } = await trip();
  const pdf = await e.call('admin', 'POST', '/reports/made', { tripIds: [id], format: 'HOJAS' }); assert.equal(pdf.status, 200); assert.equal(pdf.raw.subarray(0, 4).toString(), '%PDF');
  const m = await e.ok('admin', 'GET', '/reports/monthly?month=2026-06'); assert.ok(m.items.length && m.items.every((x: any) => x.odometerM === null));
});
