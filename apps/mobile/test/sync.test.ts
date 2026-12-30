import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { GpsPoint } from '@alas/core/types';
import { CTX, DRIVER, FakeServer, fixes, newTrip, phone, T0 } from './helpers.ts';
import type { Phone } from './helpers.ts';

const trip = (p: Phone, n: number, finish = false): string => {
  const t = p.store.startTrip(newTrip());
  p.store.addPoints(t.id, fixes(0, n), CTX);
  p.clock.ms = Math.max(p.clock.ms, T0 + n * 10_000);
  if (finish) p.store.finishTrip(t.id, 1100, null);
  return t.id;
};
/** Todos los puntos del viaje, una vez cada uno y sin huecos de seq. */
const complete = (s: FakeServer, tripId: string, n: number): void => {
  const seqs = [...s.points.values()].filter((p) => p.tripId === tripId).map((p) => p.seq).sort((a, b) => a - b);
  assert.deepEqual(seqs, Array.from({ length: n }, (_, i) => i + 1));
};

test('viaje completo: inicio, puntos, eventos y fin; no queda nada pendiente', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 30);
  p.store.addEvent(id, 'INCIDENCIA', 'Pinchazo');
  p.store.finishTrip(id, 1100, 'Todo bien');
  assert.equal(await p.engine.sync(), 'AL_DIA');
  complete(s, id, 30);
  assert.equal(s.events.size, 1);
  assert.equal(s.finishes.get(id)!.lastSeq, 30);
  assert.equal(p.store.pendingCount(), 0);
  assert.equal(s.received[0]!.pendingAfter, 0);
});

test('sin red: nada se pierde, espera el reintento y después sincroniza', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 10);
  s.before = () => { throw new Error('sin red'); };
  assert.equal(await p.engine.sync(), 'SIN_RED');
  assert.equal(p.store.pendingCount(), 11);
  assert.equal(await p.engine.sync(), 'ESPERANDO');
  assert.equal(s.received.length, 1);
  s.before = null;
  p.clock.add(301);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  complete(s, id, 10);
  assert.equal(p.engine.state().attempt, 0);
});

test('la espera entre reintentos crece y tiene techo', async () => {
  const s = new FakeServer(), p = phone(s);
  trip(p, 1);
  s.before = () => { throw new Error('sin red'); };
  const waits: number[] = [];
  for (let i = 0; i < 9; i++) { await p.engine.sync({ force: true }); waits.push(p.engine.state().nextAtMs - p.clock.ms); }
  assert.ok(waits.every((w, i) => i === 0 || w >= waits[i - 1]!), String(waits));
  assert.ok(waits.at(-1)! <= 300_000);
});

test('5.000 puntos sin conexión: lotes de hasta 500 y el fin solo en el último', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 5000, true);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  complete(s, id, 5000);
  assert.equal(s.received.length, 10);
  assert.ok(s.received.every((b) => b.points.length <= 500));
  assert.equal(s.received[0]!.starts.length, 1);
  assert.deepEqual(s.received.map((b) => b.finishes.length), [0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(p.store.pendingCount(), 0);
});

test('corte a mitad de la cola: lo confirmado no se reenvía y lo demás sí', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 2000, true);
  s.before = (b) => { if (s.received.length === 3) throw new Error(`corte en ${b.batchId}`); };
  assert.equal(await p.engine.sync(), 'SIN_RED');
  assert.equal(s.points.size, 1000);
  s.before = null;
  assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  complete(s, id, 2000);
  assert.equal(s.received.reduce((n, b) => n + b.points.length, 0), 2500);
});

test('respuesta perdida después de guardar: reenvía el mismo lote, idéntico y sin duplicar', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 40, true);
  s.after = () => { throw new Error('se cortó la respuesta'); };
  assert.equal(await p.engine.sync(), 'SIN_RED');
  assert.equal(p.store.pendingCount(), 42);
  // Lo que se capture mientras tanto no cambia el lote que ya salió.
  p.store.startTrip(newTrip({ odometerStartKm: 1100 }));
  s.after = null;
  assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  const same = ({ sentAt: _s, pendingAfter: _p, ...b }: any) => b;
  assert.deepEqual(same(s.received[1]!), same(s.received[0]!));
  complete(s, id, 40);
  assert.equal(s.starts.size, 2);
  assert.equal(p.store.pendingCount(), 0);
});

test('confirmación parcial: solo queda sincronizado lo que figura en acked', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 20, true);
  const skipped = new Set<string>();
  s.save = (x) => { if (s.received.length === 1 && s.points.size >= 12 && !s.starts.has(x) && !skipped.has(x)) { skipped.add(x); return false; } return true; };
  s.after = () => { if (s.received.length === 1) s.save = null; };
  assert.equal(await p.engine.sync(), 'AL_DIA');
  assert.equal(s.received[1]!.points.length, 8);
  complete(s, id, 20);
});

test('rechazo sin reintento: se conserva, se muestra y no frena al resto', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 10, true);
  const bad = p.db.all<{ id: string }>('SELECT id FROM points WHERE seq = 5')[0]!.id;
  s.reject = (x) => (x === bad ? { code: 'DATO_INVALIDO', message: 'lat inválida', retryable: false } : null);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  assert.equal(s.points.size, 9);
  assert.equal(s.finishes.size, 1);
  assert.deepEqual(p.store.rejected().map((r) => [r.table, r.id, r.code, r.message]), [['points', bad, 'DATO_INVALIDO', 'lat inválida']]);
  p.clock.add(400 * 86_400);
  p.store.purge(30);
  assert.equal(p.db.all('SELECT 1 FROM points').length, 10);
  s.reject = null;
  assert.equal(p.store.retryRejected(), 1);
  await p.engine.sync();
  complete(s, id, 10);
});

test('inicio rechazado: los puntos quedan guardados y salen cuando se corrige', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 700, true);
  s.reject = (_x, part) => (part === 'starts' ? { code: 'CAMION_NO_AUTORIZADO', message: 'No asignado', retryable: false } : null);
  await p.engine.sync();
  const sent = s.received.length;
  assert.equal(s.points.size, 0);
  assert.equal(p.db.all('SELECT 1 FROM points WHERE sync = 0').length, 700);
  await p.engine.sync({ force: true });
  assert.equal(s.received.length, sent, 'no insiste con puntos de un viaje rechazado');
  s.reject = null;
  p.store.retryRejected();
  assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  complete(s, id, 700);
  assert.equal(s.finishes.size, 1);
});

test('rechazo con reintento: queda pendiente y no gira en vacío', async () => {
  const s = new FakeServer(), p = phone(s);
  trip(p, 5);
  s.reject = () => ({ code: 'OCUPADO', message: 'Probá más tarde', retryable: true });
  assert.equal(await p.engine.sync(), 'ERROR');
  assert.equal(s.received.length, 1);
  assert.equal(p.store.pendingCount(), 6);
  assert.equal(p.engine.state().lastError, 'Probá más tarde');
});

test('el servidor perdió un viaje ya confirmado: se reenvía el inicio', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 5);
  await p.engine.sync();
  s.starts.clear();
  p.store.addPoints(id, fixes(5, 5), CTX);
  await p.engine.sync();
  assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  complete(s, id, 10);
  assert.ok(s.starts.has(id));
});

test('el servidor volvió a una copia vieja: se reenvía el viaje entero, no solo el inicio', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 50);
  await p.engine.sync(); assert.equal(s.points.size, 50);
  s.starts.clear(); s.points.clear(); p.store.addPoints(id, fixes(50, 5), CTX);
  await p.engine.sync(); assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  complete(s, id, 55);
});

test('un viaje ya entregado y cerrado también vuelve si el servidor avisa que cambió de base', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 20, true);
  await p.engine.sync(); s.starts.clear(); s.points.clear(); s.finishes.clear(); s.epoch = 'b';
  const otro = trip(p, 2); await p.engine.sync({ force: true }); assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  assert.equal([...s.points.values()].filter((x) => x.tripId === id).length, 20); assert.ok(s.finishes.has(id)); assert.ok(s.starts.has(otro));
  const n = s.received.length; assert.equal(await p.engine.sync({ force: true }), 'AL_DIA'); assert.equal(s.received.length, n, 'una sola vez');
});

test('401: no borra nada, pide iniciar sesión y retoma el mismo lote', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 15, true);
  s.before = () => ({ status: 401, body: { error: { code: 'SESION', message: 'Venció' } } });
  assert.equal(await p.engine.sync(), 'SIN_SESION');
  assert.equal(p.session, null);
  assert.equal(p.store.pendingCount(), 17);
  assert.equal(await p.engine.sync({ force: true }), 'SIN_SESION');
  assert.equal(s.received.length, 1);
  s.before = null;
  p.session = { token: 't2', driverId: DRIVER };
  assert.equal(await p.engine.sync({ force: true }), 'AL_DIA');
  assert.equal(s.received[1]!.batchId, s.received[0]!.batchId);
  complete(s, id, 15);
});

test('otro conductor en el mismo teléfono: no envía registros ajenos con su sesión', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 5, true);
  p.session = { token: 'tB', driverId: 'd0000000-0000-4000-8000-000000000002' };
  assert.equal(await p.engine.sync(), 'AL_DIA');
  assert.equal(s.received.length, 0);
  assert.equal(p.store.pendingCount(DRIVER), 7);
  p.session = { token: 'tA', driverId: DRIVER };
  await p.engine.sync();
  complete(s, id, 5);
});

test('dos llamadas y dos sincronizadores a la vez: un solo envío en vuelo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'alas-')), path = join(dir, 'a.db');
  try {
    const s = new FakeServer(), ui = phone(s, { path }), task = phone(s, { path, clock: ui.clock }), id = trip(ui, 1800, true);
    const r = await Promise.all([ui.engine.sync(), task.engine.sync(), ui.engine.sync(), task.engine.sync()]);
    assert.deepEqual(r.toSorted(), ['AL_DIA', 'AL_DIA', 'OCUPADO', 'OCUPADO']);
    assert.equal(s.maxInFlight, 1);
    assert.equal(s.received.reduce((n, b) => n + b.points.length, 0), 1800);
    complete(s, id, 1800);
    ui.db.close(); task.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('el turno de un proceso muerto vence solo', async () => {
  const s = new FakeServer(), p = phone(s);
  trip(p, 3);
  p.store.set('sync_lease', { owner: 'proceso-muerto', untilMs: p.clock.ms + 50_000 });
  assert.equal(await p.engine.sync(), 'OCUPADO');
  p.clock.add(51);
  assert.equal(await p.engine.sync(), 'AL_DIA');
});

test('cierre inesperado con un lote en vuelo: al reabrir la base sigue el mismo lote', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'alas-')), path = join(dir, 'a.db');
  try {
    const s = new FakeServer(), a = phone(s, { path }), id = trip(a, 600);
    s.after = () => { throw new Error('murió la app'); };
    await a.engine.sync();
    a.db.close();
    s.after = null;
    const b = phone(s, { path, clock: a.clock });
    b.clock.add(400);
    assert.equal(b.store.activeTrip()!.id, id);
    b.store.addPoints(id, fixes(600, 10), CTX);
    b.store.finishTrip(id, 1100, null);
    assert.equal(await b.engine.sync(), 'AL_DIA');
    assert.equal(s.received[1]!.batchId, s.received[0]!.batchId);
    complete(s, id, 610);
    assert.equal(s.finishes.get(id)!.lastSeq, 610);
    b.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('proceso matado sin cerrar la base: están todos los puntos confirmados en disco', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alas-')), path = join(dir, 'a.db');
  try {
    const r = spawnSync(process.execPath, ['--no-warnings', join(import.meta.dirname, 'crash-child.ts'), path], { encoding: 'utf8' });
    const written = Number(/escritos=(\d+)/.exec(r.stdout)?.[1]);
    assert.equal(written, 250, r.stderr);
    assert.notEqual(r.status, 0);
    const p = phone(new FakeServer(), { path }), t = p.store.activeTrip()!;
    assert.equal(p.store.points(t.id).length, 250);
    assert.equal(t.last_seq, 250);
    p.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('un 200 que no es del servidor (portal cautivo) no confirma nada', async () => {
  const s = new FakeServer(), p = phone(s);
  trip(p, 5);
  for (const body of ['<html>Aceptá los términos</html>', null, { batchId: 'otro', acked: {}, rejected: [], config: {} }]) {
    s.before = () => ({ status: 200, body });
    assert.equal(await p.engine.sync({ force: true }), 'SIN_RED');
  }
  assert.equal(p.store.pendingCount(), 6);
});

test('un acked con ids que no son del lote no marca nada de más', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 501);
  const extra = p.db.all<{ id: string }>('SELECT id FROM points WHERE seq = 501')[0]!.id;
  s.after = () => { throw new Error('x'); };
  await p.engine.sync();
  const b = s.received[0]!;
  s.before = () => ({ status: 200, body: { batchId: b.batchId, serverTime: new Date(T0).toISOString(), acked: { starts: [id], points: [...b.points.map((x) => x.id), extra], events: [], finishes: [] }, rejected: [], config: {} } });
  await p.engine.sync({ force: true, budgetMs: -1 });
  assert.equal(p.db.all('SELECT 1 FROM points WHERE sync = 0').length, 1);
});

test('un registro que rompe el lote entero queda aislado y pasa el resto', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 60, true);
  const bad = p.db.all<{ id: string }>('SELECT id FROM points WHERE seq = 33')[0]!.id;
  s.before = (b) => (b.points.some((x: GpsPoint) => x.id === bad) ? { status: 400, body: { error: { code: 'X', message: 'Lote inválido' } } } : undefined);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  assert.equal(s.points.size, 59);
  assert.deepEqual(p.store.rejected().map((r) => r.id), [bad]);
  assert.ok(s.finishes.has(id));
});

test('si el servidor responde 400 a todo, no manda la cola entera a rechazados', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 100);
  await p.engine.sync();
  p.store.addPoints(id, fixes(100, 100), CTX);
  s.before = () => ({ status: 400, body: null });
  assert.equal(await p.engine.sync({ force: true }), 'ERROR');
  assert.ok(p.store.rejected().length <= 3);
  assert.ok(p.store.pendingCount() >= 97);
});

test('error 500: conserva todo y muestra el motivo', async () => {
  const s = new FakeServer(), p = phone(s);
  trip(p, 5);
  s.before = () => ({ status: 500, body: null });
  assert.equal(await p.engine.sync(), 'ERROR');
  assert.equal(p.store.pendingCount(), 6);
  assert.match(p.engine.state().lastError!, /500/);
});

test('cambiar el destino en viaje: viaja como evento y no toca el inicio que se puede reenviar', async () => {
  const s = new FakeServer(), p = phone(s), id = trip(p, 5), before = p.store.trip(id)!.payload;
  p.store.changeDestination(id, { placeId: null, text: null, lat: -25.4, lon: -57.2 }, 'Portón 2');
  assert.equal(p.store.trip(id)!.payload, before); assert.equal(p.store.trip(id)!.destination, 'Portón 2');
  assert.deepEqual(p.store.movedTo(id), { placeId: null, text: 'Portón 2', lat: -25.4, lon: -57.2 }); assert.equal(p.store.movedTo('otro'), null);
  assert.equal(await p.engine.sync(), 'AL_DIA');
  const [e] = [...s.events.values()] as any[];
  assert.deepEqual(e.destination, { placeId: null, text: 'Portón 2', lat: -25.4, lon: -57.2 }); assert.equal(e.note, 'Nuevo destino: Portón 2');
  assert.equal(p.store.pendingCount(), 0);
});
