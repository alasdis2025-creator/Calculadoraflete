// Auditoría QA y seguridad (Agente 8). Cada prueba describe el comportamiento correcto: en rojo = la falla existe.
// Las marcadas "bien:" son controles que pasan.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { PASS, batch, drive, fullTrip, setup, start } from './helpers.ts';
import type { Env } from './helpers.ts';

const KEY = 'clave-gateway-de-prueba', IMEI = '123456789012345';
let e: Env;
const iso = (ms: number) => new Date(ms).toISOString();
const trip = (id: string) => e.ok('admin', 'GET', `/trips/${id}`);
const live = async (truckId: string) => (await e.ok('oper', 'GET', '/live')).items.find((x: any) => x.truckId === truckId);
const finish = (tripId: string, atMs: number, odometerEndKm: number, lastSeq: number) => ({ tripId, finishedAt: iso(atMs), odometerEndKm, notes: null, lastSeq });
const tracker = async (fixMs: number, lat: number, lon: number, over: object = {}) =>
  (await e.call(null, 'POST', '/telematics/traccar', { position: { id: 1, fixTime: iso(fixMs), valid: true, latitude: lat, longitude: lon, speed: 32.4, course: 90, accuracy: 5, attributes: {}, ...over }, device: { uniqueId: IMEI } }, { 'x-gateway-key': KEY })).body;

before(async () => {
  e = await setup(KEY);
  await e.ok('admin', 'POST', '/devices', { imei: IMEI, truckId: e.b.truck.id });
  await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', pricePerKm: '4500', providerId: e.prov.id, validFrom: '2026-01-01' });
  await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', pricePerKm: '4000', providerId: e.prov2.id, validFrom: '2026-01-01', validTo: '2026-05-31' });
  await e.ok('admin', 'POST', '/tariffs', { currency: 'PYG', pricePerKm: '6000', providerId: e.prov2.id, validFrom: '2026-06-01' });
});
after(() => e.close());
beforeEach(async () => {
  await e.db.query(`update trips set status = 'ANULADO' where status = 'EN_CURSO'`);
  await e.db.query('update trips set dirty = false'); await e.db.query('delete from truck_live');
  e.advance(3600); await e.relogin();
});

// ───────── Dinero ─────────
test('D1 el mismo recorrido no se puede cobrar dos veces con dos viajes superpuestos en el tiempo', async () => {
  const t0 = e.clock.t, one = await fullTrip(e, { km: 20 });
  // Segundo teléfono (o reinstalación) con la misma cuenta: mismo camión, mismo horario, mismos km. Llega cuando el primero ya cerró.
  const s = start(e.a, t0), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 20 }), end = Date.parse(pts.at(-1)!.deviceTime);
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: pts, finishes: [finish(s.id, end, 1020, pts.length)] }));
  await e.processDirty();
  const two = await trip(s.id);
  if (two.reviewReasons.length === 0) {
    for (const id of [one.id, s.id]) await e.ok('admin', 'POST', `/trips/${id}/approve`);
    const l = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov.id, from: '2026-06-01', to: '2026-06-30', currency: 'PYG' });
    assert.fail(`dos viajes superpuestos quedaron ${two.status} sin motivo de revisión; la liquidación paga ${l.totalMinor} por ${l.items.length} viajes (lo real es 90000 por uno)`);
  }
});

test('D2 un teléfono con la fecha atrasada no define en silencio con qué tarifa se paga', async () => {
  // El GPS da la hora real; el reloj del teléfono (startedAt, sentAt) está 40 días atrás. sentAt contra la hora del servidor lo delata.
  await e.db.query(`update truck_assignments set valid_from = '2026-01-02' where truck_id = $1 and valid_to is null`, [e.b.truck.id]); // asignación de hace meses, como en la operación real
  const t0 = e.clock.t, skew = 40 * 86_400_000, s = start(e.b, t0 - skew), pts = drive({ tripId: s.id, truckId: e.b.truck.id, startMs: t0, km: 20 });
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer2', 'POST', '/sync', batch({ sentAt: iso(e.clock.t - skew), starts: [s], points: pts, finishes: [finish(s.id, Date.parse(pts.at(-1)!.deviceTime), 1020, pts.length)] }));
  await e.processDirty();
  const t = await trip(s.id);
  if (t.reviewReasons.length === 0) {
    await e.ok('admin', 'POST', `/trips/${s.id}/approve`);
    const l = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov2.id, from: '2026-01-01', to: '2026-05-31', currency: 'PYG' });
    assert.fail(`viaje de junio registrado el ${t.startedAt}, ${t.status} sin aviso; se liquida a ${l.items[0].pricePerKm}/km (total ${l.totalMinor}; con la tarifa de junio son 120000)`);
  }
});

test('D3 un adicional cargado en otra moneda se puede corregir y no deja el viaje impago para siempre', async () => {
  const { id } = await fullTrip(e, { who: 'b', km: 10, odo0: 3000 });
  const x = await e.call('fin', 'POST', `/trips/${id}/extras`, { kind: 'PEAJE', amountMinor: '3000', currency: 'USD', reason: 'Peaje cargado en la moneda equivocada' });
  if (x.status >= 400) return; // rechazarlo al cargarlo también es correcto
  await e.ok('fin', 'POST', `/trips/${id}/extras`, { kind: 'AJUSTE', amountMinor: '-3000', currency: 'USD', reason: 'Anula el peaje mal cargado' });
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const day = new Date(e.clock.t).toISOString().slice(0, 10);
  for (const currency of ['PYG', 'USD']) {
    const r = await e.call('fin', 'POST', '/settlements', { providerId: e.prov2.id, from: '2026-06-01', to: day, currency });
    if (r.status < 300 && r.body.items.some((i: any) => i.tripId === id)) return;
  }
  assert.fail('el viaje aprobado no entra en ninguna liquidación (ni PYG ni USD) aunque el adicional esté compensado');
});

test('D4 una liquidación anulada conserva el detalle de sus adicionales', async () => {
  const { id } = await fullTrip(e, { km: 10, odo0: 4000 });
  await e.ok('fin', 'POST', `/trips/${id}/extras`, { kind: 'PEAJE', amountMinor: '30000', currency: 'PYG', reason: 'Peaje Ypacaraí' });
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const s = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov.id, from: '2026-06-01', to: '2026-06-30', currency: 'PYG' });
  const line = (x: any) => x.items.find((i: any) => i.tripId === id);
  assert.equal(line(s).extras.length, 1);
  const v = await e.ok('admin', 'POST', `/settlements/${s.id}/void`, { reason: 'período equivocado' });
  assert.equal(line(v).extrasMinor, '30000'); assert.equal(line(v).extras.length, 1, 'la línea dice 30000 de adicionales y el detalle quedó vacío');
});

test('D5 un viaje que sale con menos odómetro que el fin del anterior queda para revisar', async () => {
  await fullTrip(e, { who: 'b', km: 20, odo0: 5000 });
  const { trip: t } = await fullTrip(e, { who: 'b', km: 20, odo0: 5000 });
  assert.ok(t.reviewReasons.includes('ODOMETRO_MENOR_AL_DE_REFERENCIA'), `el camión terminó en 5020 y volvió a salir en 5000: ${t.status}, motivos ${JSON.stringify(t.reviewReasons)}`);
});

test('bien: pagar dos veces a la vez registra un solo pago', async () => {
  const { id } = await fullTrip(e, { km: 10, odo0: 6000 }); await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const s = await e.ok('fin', 'POST', '/settlements', { providerId: e.prov.id, from: '2026-06-01', to: '2026-06-30', currency: 'PYG' });
  await e.ok('admin', 'POST', `/settlements/${s.id}/approve`);
  const pay = () => e.call('fin', 'POST', `/settlements/${s.id}/pay`, { paidOn: '2026-06-30', method: 'Transferencia', reference: 'X' });
  assert.deepEqual((await Promise.all([pay(), pay(), pay()])).map((r) => r.status).sort(), [200, 409, 409]);
});

// ───────── Sincronización ─────────
test('S1 dos viajes seguidos hechos sin conexión no son un viaje simultáneo', async () => {
  const t0 = e.clock.t, s1 = start(e.a, t0, 7000), p1 = drive({ tripId: s1.id, truckId: e.a.truck.id, startMs: t0, km: 5 }), end1 = Date.parse(p1.at(-1)!.deviceTime);
  const s2 = start(e.a, end1 + 600_000, 7005);
  e.clock.t = end1 + 700_000;
  // Así arma el lote el teléfono: todos los inicios primero y, en el mismo envío, el fin del primero.
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s1, s2], points: p1, finishes: [finish(s1.id, end1, 7005, p1.length)] }));
  const t = await trip(s2.id), l = await live(e.a.truck.id);
  assert.deepEqual([t.reviewReasons, t.conflictWith, l.tripId], [[], null, s2.id], 'el segundo viaje salió 10 min después de terminar el primero');
});

test('S2 un dato que la base no admite no hace caer el lote entero', async (t) => {
  const planned = async () => (await e.ok('oper', 'POST', '/trips', { truckId: e.a.truck.id, driverId: e.a.driver.id, scheduledFor: iso(e.clock.t), originText: 'X', destinationText: 'Y' })).id as string;
  const ev = (tripId: string, over: object) => ({ id: randomUUID(), tripId, kind: 'OBSERVACION' as const, occurredAt: iso(e.clock.t), lat: null, lon: null, note: 'ok', ...over });
  const cases: [string, (s: any, p: any) => any | Promise<any>][] = [
    ['observación con carácter nulo', (s) => ({ events: [ev(s.id, { note: 'a\u0000b' })] })],
    ['lastSeq mayor que un entero de 32 bits', (s) => ({ finishes: [finish(s.id, e.clock.t, 1001, 3_000_000_000)] })],
    ['pendingAfter mayor que un entero de 32 bits', () => ({ pendingAfter: 3_000_000_000 })],
    ['precisión fuera del rango de real (1e39)', (_s, p) => ({ extra: { ...p, id: randomUUID(), accuracyM: 1e39 } })],
    ['velocidad casi cero (1e-60)', (_s, p) => ({ extra: { ...p, id: randomUUID(), speedMps: 1e-60 } })],
    ['desfase horario +18:00', (_s, p) => ({ extra: { ...p, id: randomUUID(), deviceTime: '2026-06-10T12:00:00+18:00' } })],
    ['año 0000', (_s, p) => ({ extra: { ...p, id: randomUUID(), deviceTime: '0000-01-01T00:00:00Z' } })],
    ['viaje programado con un lugar que el servidor no tiene', async (s) => { s.plannedTripId = await planned(); s.originPlaceId = randomUUID(); return {}; }],
    ['puntos ya guardados sobre el viaje programado', async (s, p) => {
      s.plannedTripId = await planned();
      await e.ok('chofer', 'POST', '/sync', batch({ points: [{ ...p, id: randomUUID(), tripId: s.plannedTripId }] })); return {};
    }],
  ];
  for (const [name, make] of cases) await t.test(name, async () => {
    await e.db.query(`update trips set status = 'ANULADO' where status = 'EN_CURSO'`);
    const s: any = start(e.a, e.clock.t), [p] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1 }), { extra, ...over } = await make(s, p);
    const r = await e.call('chofer', 'POST', '/sync', batch({ starts: [s], points: extra ? [p, extra] : [p], ...over } as any));
    assert.equal(r.status, 200, `respondió ${r.status} ${r.body?.error?.code}: el teléfono reintenta el mismo lote sin fin`);
    assert.deepEqual(r.body.acked.points.slice(0, 1), [p!.id]);
  });
});

test('S3 un fin con fecha imposible no deja a la oficina sin la lista de viajes', async () => {
  const s = start(e.a, e.clock.t);
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], finishes: [finish(s.id, Date.parse('2099-12-31T00:00:00Z'), 1001, 0)] }));
  const r = await e.call('oper', 'GET', '/trips');
  await e.db.query('update trips set finished_at = started_at where id = $1', [s.id]);
  assert.equal(r.status, 200, 'un solo viaje de un conductor hace fallar GET /trips para todos');
});

test('S4 un punto con fecha futura no congela el camión en el mapa', async () => {
  const s = start(e.a, e.clock.t), pts = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 5 });
  e.clock.t = Date.parse(pts.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [{ ...pts[0]!, deviceTime: '2031-01-01T00:00:00Z' }] }));
  await e.ok('chofer', 'POST', '/sync', batch({ points: pts.slice(1) }));
  assert.equal((await live(e.a.truck.id)).lon, pts.at(-1)!.lon, 'la posición sigue siendo la del punto con fecha 2031');
});

test('S5 reenviar el mismo fin tras perder la respuesta se confirma, también con dos decimales en el odómetro', async () => {
  const s = start(e.a, e.clock.t); e.advance(60);
  const b = batch({ starts: [s], finishes: [finish(s.id, e.clock.t, 1000.25, 0)] });
  assert.deepEqual((await e.ok('chofer', 'POST', '/sync', b)).acked.finishes, [s.id]);
  const r = await e.ok('chofer', 'POST', '/sync', b);
  assert.deepEqual([r.acked.finishes, r.rejected.map((x: any) => x.code)], [[s.id], []]);
});

test('S6 un id en mayúsculas guardado se confirma', async () => {
  const s = start(e.a, e.clock.t), [p] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1 }), id = p!.id.toUpperCase();
  const r = await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [{ ...p!, id }] }));
  assert.equal((await e.db.query('select count(*)::int as n from gps_points where id = $1', [id]))[0]!.n, 1);
  assert.deepEqual([r.acked.points, r.rejected.map((x: any) => x.code)], [[id], []], 'quedó guardado y se informó como rechazado definitivo');
});

// ───────── Rastreador ─────────
test('R1 los puntos del rastreador posteriores al fin del viaje no suman km', async () => {
  const t0 = e.clock.t, s = start(e.b, t0, 8000), all = drive({ tripId: s.id, truckId: e.b.truck.id, startMs: t0, km: 20 }), half = all.length >> 1, end = Date.parse(all[half]!.deviceTime);
  await e.ok('chofer2', 'POST', '/sync', batch({ starts: [s] }));
  // El teléfono quedó sin internet: el fin (km 10) llega después; mientras tanto el rastreador siguió informando.
  for (const p of all) { e.clock.t = Date.parse(p.deviceTime) + 1000; assert.equal((await tracker(Date.parse(p.deviceTime), p.lat, p.lon)).stored, true); }
  await e.ok('chofer2', 'POST', '/sync', batch({ points: all.slice(0, half + 1), finishes: [finish(s.id, end, 8010, half + 1)] }));
  await e.processDirty();
  const t = await trip(s.id);
  assert.ok(Math.abs(t.gpsM - 10_000) < 200, `el viaje terminó en el km 10 y se midieron ${t.gpsM} m (${t.gpsSource}); ${t.status} ${JSON.stringify(t.reviewReasons)}`);
});

test('R2 el rastreador no tapa que el teléfono dejó de comunicarse', async () => {
  const t0 = e.clock.t, s = start(e.b, t0, 9000);
  await e.ok('chofer2', 'POST', '/sync', batch({ starts: [s], pendingAfter: 40 }));
  e.advance(2 * 3600); await tracker(e.clock.t - 1000, -25.3, -57.5); await e.evaluateAlerts();
  const n = (await e.ok('oper', 'GET', '/alerts?kind=SIN_SINCRONIZAR')).items.filter((a: any) => a.tripId === s.id).length;
  assert.deepEqual([(await live(e.b.truck.id)).lastContact, n], [iso(t0), 1], 'el teléfono lleva 2 h sin sincronizar');
});

test('R3 una posición atrasada del viaje anterior no saca del mapa al viaje en curso', async () => {
  const t0 = e.clock.t, s1 = start(e.b, t0, 9100); e.advance(600);
  await e.ok('chofer2', 'POST', '/sync', batch({ starts: [s1], finishes: [finish(s1.id, e.clock.t, 9105, 0)] })); e.advance(60);
  const s2 = start(e.b, e.clock.t, 9105); await e.ok('chofer2', 'POST', '/sync', batch({ starts: [s2] }));
  assert.equal((await live(e.b.truck.id)).tripId, s2.id);
  await tracker(t0 + 300_000, -25.3, -57.5);
  assert.equal((await live(e.b.truck.id)).tripId, s2.id);
});

// ───────── Permisos ─────────
test('P1 Finanzas ve importes y km, no ubicaciones', async () => {
  const s = start(e.a, e.clock.t), go = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 2 }), last = go.at(-1)!;
  const still = Array.from({ length: 20 }, (_, i) => ({ ...last, id: randomUUID(), seq: go.length + 1 + i, speedMps: 0, deviceTime: iso(Date.parse(last.deviceTime) + (i + 1) * 60_000) }));
  e.clock.t = Date.parse(still.at(-1)!.deviceTime) + 1000;
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [...go, ...still] })); await e.processDirty();
  const t = await e.ok('fin', 'GET', `/trips/${s.id}`);
  assert.equal(t.stops.some((x: any) => x.lat != null), false, 'GET /trips/:id le entrega a FINANZAS dónde y cuándo paró el conductor'); assert.equal(t.startLat ?? null, null);
});

test('P2 el bloqueo por intentos no revela qué usuarios existen', async () => {
  const six = async (username: string) => { let s = 0; for (let i = 0; i < 6; i++) s = (await e.call(null, 'POST', '/auth/login', { username, password: 'mala' })).status; return s; };
  const [real, fake] = [await six('admin2'), await six('no-existe')];
  await e.db.query('update users set failed_logins = 0, locked_until = null');
  assert.equal(real, fake);
});

test('bien: sin clave configurada el gateway queda cerrado y un conductor no puede hacerse pasar por rastreador', async () => {
  const body = { position: { id: 1, fixTime: iso(e.clock.t), latitude: 0, longitude: 0 }, device: { uniqueId: IMEI } }, k = e.ctx.gatewayKey;
  e.ctx.gatewayKey = null; const r = await e.call(null, 'POST', '/telematics/traccar', body, { 'x-gateway-key': '' }); e.ctx.gatewayKey = k;
  assert.equal(r.status, 401); assert.equal((await e.call('chofer', 'POST', '/telematics/traccar', body)).status, 401);
  const s = start(e.a, e.clock.t), [p] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: e.clock.t, km: 1, over: { source: 'DISPOSITIVO' } });
  assert.deepEqual((await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: [p!] }))).acked.points, []);
  assert.equal((await e.call(null, 'POST', '/auth/login', { username: 'oper', password: PASS })).status, 200);
});

// ───────── Producción (driver pg) ─────────
test('G1 si PostgreSQL se reinicia, la API no se cae', async () => {
  // Servidor falso con lo mínimo del protocolo: atiende una consulta y corta la conexión ociosa como hace un reinicio (57P01).
  const code = `
    import net from 'node:net';
    const { openPg } = await import(${JSON.stringify(new URL('../src/db.ts', import.meta.url).href)});
    const msg = (t, b) => { const h = Buffer.alloc(5); h.write(t); h.writeInt32BE(b.length + 4, 1); return Buffer.concat([h, b]); };
    const ready = msg('Z', Buffer.from('I')); let sock;
    const srv = net.createServer((s) => { sock = s; let first = true; s.on('error', () => {}); s.on('data', () => {
      if (first) { first = false; s.write(Buffer.concat([msg('R', Buffer.alloc(4)), ready])); } else s.write(Buffer.concat([msg('C', Buffer.from('SELECT 0\\0')), ready])); }); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const db = await openPg('postgres://u:p@127.0.0.1:' + srv.address().port + '/x');
    await db.query('select 1'); console.log('CONECTADA');
    setTimeout(() => sock.end(msg('E', Buffer.from('SFATAL\\0C57P01\\0Mterminating connection\\0\\0'))), 100);
    setTimeout(() => { console.log('SIGUE_VIVA'); process.exit(0); }, 1500);`;
  const c = spawn(process.execPath, ['--input-type=module', '-e', code]); let out = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  const exit = await new Promise((r) => c.on('close', r));
  assert.match(out, /CONECTADA/); assert.deepEqual([exit, /SIGUE_VIVA/.test(out)], [0, true], out.slice(0, 600));
});

// ───────── Procesamiento ─────────
test('C1 un viaje que falla al procesarse no frena a los demás', async () => {
  const ids: string[] = [];
  for (const [who, u] of [[e.a, 'chofer'], [e.b, 'chofer2']] as const) {
    const s = start(who, e.clock.t), pts = drive({ tripId: s.id, truckId: who.truck.id, startMs: e.clock.t, km: 2 }); ids.push(s.id);
    await e.ok(u, 'POST', '/sync', batch({ starts: [s], points: pts })); e.advance(1);
  }
  const tx = e.ctx.db.tx; // Falla inyectada solo en el primer viaje.
  e.ctx.db.tx = ((fn: any) => tx((q) => fn({ query: async (sql: string, p?: unknown[]) => { if (sql.startsWith('select t.*, r.planned_m') && p?.[0] === ids[0]) throw new Error('falla inyectada'); return q.query(sql, p); } }))) as any;
  try { for (let i = 0; i < 3; i++) await e.processDirty().catch(() => {}); } finally { e.ctx.db.tx = tx; }
  assert.ok((await trip(ids[1]!)).gpsM > 1900, 'el segundo viaje sigue sin medirse después de tres vueltas');
});

test('C2 puntos de una misma parada que llegan en tres tandas desordenadas no traban el viaje', async () => {
  const t0 = e.clock.t, s = start(e.a, t0), [p] = drive({ tripId: s.id, truckId: e.a.truck.id, startMs: t0, km: 1 });
  const still = Array.from({ length: 61 }, (_, i) => ({ ...p!, id: randomUUID(), seq: i + 1, speedMps: 0, deviceTime: iso(t0 + i * 30_000) }));
  e.clock.t = t0 + 61 * 30_000;
  // Llega el final de la parada, después el principio (dos paradas por el hueco) y por último el medio, que las une.
  await e.ok('chofer', 'POST', '/sync', batch({ starts: [s], points: still.slice(40) })); await e.processDirty();
  await e.ok('chofer', 'POST', '/sync', batch({ points: still.slice(0, 21) })); await e.processDirty();
  assert.equal((await trip(s.id)).stops.length, 2, 'preparación: dos paradas separadas por un hueco');
  await e.ok('chofer', 'POST', '/sync', batch({ points: still.slice(21, 40) }));
  let error = ''; for (let i = 0; i < 3; i++) error = await e.processDirty().then(() => '', (x) => String(x.message));
  const [d] = await e.db.query('select dirty from trips where id = $1', [s.id]);
  assert.deepEqual([error, d!.dirty], ['', false], 'falla en cada vuelta: el viaje no se puede aprobar y, por C1, frena la cola entera');
  assert.equal((await trip(s.id)).stops.length, 1);
});

// ───────── Límite de día (al final: mueve el reloj al 30 de junio) ─────────
test('bien: un viaje que sale 23:30 del 30 de junio en Asunción es de junio en tarifa, liquidación e informe', async () => {
  e.clock.t = Date.parse('2026-07-01T02:30:00Z'); await e.relogin();
  const { id, trip: t } = await fullTrip(e, { who: 'b', km: 10, odo0: 9900 }); assert.equal(t.startedAt, '2026-07-01T02:30:00.000Z');
  await e.ok('admin', 'POST', `/trips/${id}/approve`);
  const S = (d: string) => e.call('fin', 'POST', '/settlements', { providerId: e.prov2.id, from: d, to: d, currency: 'PYG' });
  assert.equal((await S('2026-07-01')).body.error.code, 'SIN_VIAJES');
  assert.deepEqual((await S('2026-06-30')).body.items.map((i: any) => i.tripId), [id]);
  assert.equal((await e.ok('fin', 'GET', '/reports/monthly?month=2026-07')).items.length, 0);
});
