// El motor real del teléfono (apps/mobile/src/data) contra la API real. Nada simulado salvo la red, que falla a propósito.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Store } from '../../../apps/mobile/src/data/store.ts';
import { SyncEngine } from '../../../apps/mobile/src/data/sync.ts';
import { nodeDb } from '../../../apps/mobile/test/helpers.ts';
import { drive, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env; const dir = mkdtempSync(join(tmpdir(), 'alas-e2e-'));
before(async () => { e = await setup(); }); after(async () => { await e.close(); rmSync(dir, { recursive: true, force: true }); });

test('viaje de 120 km con cortes, respuestas perdidas y la app cerrada a la mitad: llega completo y sin duplicados', async () => {
  const path = join(dir, 'tel.db'), t0 = e.clock.t, deps = { now: () => e.clock.t, uuid: randomUUID };
  let n = 0; const net = { mode: 'mala' as 'mala' | 'sin' | 'buena' }, seen = { lost: 0, cut: 0 };
  const open = () => {
    const db = nodeDb(path), store = new Store(db, deps);
    const engine = new SyncEngine(store, { ...deps, rand: () => 0.5, session: async () => ({ token: 'x', driverId: e.a.driver.id }), onUnauthorized: async () => {}, post: async (b) => {
      if (net.mode === 'sin') throw new Error('sin red');
      const k = net.mode === 'mala' ? n++ % 3 : 2;
      if (k === 0) { seen.cut++; throw new Error('corte antes de llegar'); }
      const r = await e.call('chofer', 'POST', '/sync', b);
      if (k === 1) { seen.lost++; throw new Error('respuesta perdida'); }
      return { status: r.status, body: r.body };
    } });
    return { db, store, engine };
  };
  let ph = open();
  const trip = ph.store.startTrip({ driverId: e.a.driver.id, truckId: e.a.truck.id, plate: 'AAA111', plannedTripId: null, odometerStartKm: 5000, originPlaceId: null, destinationPlaceId: null, originText: 'Asunción', destinationText: 'Coronel Oviedo', originLabel: null, destinationLabel: null, startFix: null });
  const pts = drive({ tripId: trip.id, truckId: e.a.truck.id, startMs: t0, km: 120 });
  for (const [i, p] of pts.entries()) {
    e.clock.t = Date.parse(p.deviceTime);
    ph.store.addPoints(trip.id, [{ t: e.clock.t, lat: p.lat, lon: p.lon, accuracyM: p.accuracyM, speedMps: p.speedMps, headingDeg: 90, altitudeM: 120, mocked: false }], { source: 'APP_ANDROID', batteryPct: 70, online: net.mode !== 'sin' });
    net.mode = i > 250 && i < 500 ? 'sin' : 'mala';
    if (i % 40 === 0) await ph.engine.sync({ force: true });
    if (i === 400) { ph.db.close(); ph = open(); assert.equal(ph.store.activeTrip()?.id, trip.id); } // cierre inesperado sin red
  }
  const phoneM = ph.store.distanceM(trip.id);
  ph.store.finishTrip(trip.id, 5120, 'Entregado');
  net.mode = 'mala';
  for (let i = 0; i < 40 && ph.store.pendingCount(); i++) { e.advance(1); await ph.engine.sync({ force: true }); }
  assert.equal(ph.store.pendingCount(), 0); assert.equal(ph.store.rejected().length, 0); assert.ok(seen.lost > 3 && seen.cut > 3, JSON.stringify(seen));
  await e.processDirty();
  const t = await e.ok('admin', 'GET', `/trips/${trip.id}`), [c] = await e.db.query('select count(*)::int as n, count(distinct seq)::int as s from gps_points where trip_id = $1', [trip.id]);
  assert.deepEqual([c!.n, c!.s], [pts.length, pts.length]);
  assert.equal(t.status, 'FINALIZADO', JSON.stringify(t.reviewReasons)); assert.equal(t.recognizedM, 120_000);
  assert.ok(Math.abs(t.gpsM - 120_000) < 600, `gps ${t.gpsM}`); assert.ok(Math.abs(phoneM - t.gpsM) < 5, `teléfono ${phoneM} servidor ${t.gpsM}`);
  ph.db.close();
});
