import { extname } from 'node:path';
import { readdir } from 'node:fs/promises';
// El servidor: reinicios con aviso, revisión propia y el panel servido por la misma API.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createAgent, dropLogs, judge } from '../src/agent.ts';
import type { Sample } from '../src/agent.ts';
import { setup } from './helpers.ts';
import type { Env } from './helpers.ts';
import { TYPES } from '../src/web.ts';

let e: Env, dir: string, restarts = 0;
const fine: Sample = { dbMs: 5, online: true, diskFree: 200e9, rss: 200e6, memFree: 8e9, memTotal: 16e9, workAge: 0 };
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'alas-web-')); await mkdir(join(dir, 'web', 'assets'), { recursive: true });
  await writeFile(join(dir, 'web', 'index.html'), '<title>Panel</title>'); await writeFile(join(dir, 'web', 'assets', 'a-1.js'), `//${'x'.repeat(4000)}`); await writeFile(join(dir, 'secreto.txt'), 'no');
  e = await setup(null, { webDir: join(dir, 'web'), upkeep: { restart: () => { restarts++; }, downFrom: new Date('2026-06-10T11:00:00Z'), probe: { sample: async () => fine } } });
});
after(async () => { await e.close(); await rm(dir, { recursive: true, force: true }); });

test('todos ven el reinicio programado; solo el administrador lo maneja', async () => {
  for (const who of ['oper', 'fin', 'chofer']) {
    const s = await e.ok(who, 'GET', '/server/status'); assert.equal(s.restartAt, null); assert.equal('downFrom' in s, false);
    assert.equal((await e.call(who, 'POST', '/server/restart', { minutes: 5 })).status, 403); assert.equal((await e.call(who, 'GET', '/server/health')).status, 403);
  }
  assert.equal((await e.call(null, 'GET', '/server/status')).status, 401);
  assert.equal((await e.call('admin', 'POST', '/server/restart', { minutes: 0 })).status, 400);
  const { restartAt } = await e.ok('admin', 'POST', '/server/restart', { minutes: 5 });
  assert.equal(Date.parse(restartAt), e.clock.t + 300_000); assert.equal((await e.ok('chofer', 'GET', '/server/status')).restartAt, restartAt);
  await e.ok('admin', 'POST', '/server/restart/cancel'); assert.equal((await e.ok('oper', 'GET', '/server/status')).restartAt, null); assert.equal(restarts, 0);
  const log = await e.db.query(`select action from audit_log where entity = 'server' order by id`); assert.deepEqual(log.map((x) => x.action), ['PROGRAMAR_REINICIO', 'CANCELAR_REINICIO']);
  assert.equal((await e.ok('admin', 'GET', '/server/status')).downFrom, '2026-06-10T11:00:00.000Z');
});
test('sin el arranque automático no se puede reiniciar: no volvería', async () => {
  const x = await setup(); try { const r = await x.call('admin', 'POST', '/server/restart', { minutes: 5 }); assert.deepEqual([r.status, r.body.error.code], [409, 'SIN_VIGILANTE']); assert.equal((await x.ok('admin', 'GET', '/server/health')).available, false); } finally { await x.close(); }
});
test('cada archivo del panel armado sale con un tipo conocido', async (t) => {
  const files = await readdir(new URL('../../../apps/web/dist/assets/', import.meta.url)).catch(() => null);
  if (!files) return t.skip('el panel no está armado');
  // Con un tipo genérico el navegador rechaza los módulos: así se quedó una vez sin mapa.
  assert.deepEqual([...new Set(files.map((x) => extname(x)))].filter((x) => !TYPES[x]), []);
});
test('el panel sale de la misma dirección, sin dejar ver otros archivos', async () => {
  const get = (url: string, headers = {}) => e.app.inject({ url, headers });
  for (const url of ['/', '/viajes/123', '/ajustes/servidor']) { const r = await get(url); assert.equal(r.statusCode, 200); assert.match(r.body, /Panel/); assert.equal(r.headers['cache-control'], 'no-cache'); assert.match(String(r.headers['content-security-policy']), /tiles\.openfreemap\.org/); assert.doesNotMatch(String(r.headers['content-security-policy']), /upgrade-insecure/); }
  const js = await get('/assets/a-1.js', { 'accept-encoding': 'gzip' }); assert.equal(js.headers['content-encoding'], 'gzip'); assert.match(String(js.headers['cache-control']), /immutable/);
  for (const url of ['/assets/no.js', '/../secreto.txt', '/%2e%2e/secreto.txt', '/..%5csecreto.txt', '/%00', '/v1/nada', '/v1']) { const r = await get(url); assert.equal(r.statusCode, 404, url); assert.doesNotMatch(r.body, /^no$/); }
  assert.equal((await get('/alive')).statusCode, 200);
});

/** Un agente con las mediciones en la mano. */
function rig(journal?: string) {
  const clock = { t: Date.parse('2026-06-10T12:00:00Z') }, state = { s: { ...fine }, restarts: 0, freed: 0 }, told: string[] = [];
  const agent = createAgent({ probe: { sample: async () => state.s }, now: () => new Date(clock.t), journal, tell: (t) => { told.push(t); }, restart: async () => { state.restarts++; return true; }, freeSpace: async () => { state.freed++; return 5e6; } });
  const look = async (change: Partial<Sample>, times = 1) => { state.s = { ...fine, ...change }; for (let i = 0; i < times; i++) { await agent.look(); clock.t += 60_000; } };
  return { agent, look, told, state, clock };
}
test('un tropiezo no se cuenta; un corte sí, una vez, y también la vuelta', async () => {
  const r = rig(); await r.look({ dbMs: null }); await r.look({}); assert.deepEqual(r.told, []);
  await r.look({ dbMs: null }, 10); assert.deepEqual(r.told, ['No hay conexión con la base de datos']); assert.equal((await r.agent.report()).level, 'FALLA');
  await r.look({}); const { level, summary, entries } = await r.agent.report();
  assert.deepEqual([level, summary, entries[0]!.text, entries[0]!.did], ['OK', 'Todo funciona bien', 'Volvió la base de datos', 'Duró 10 min']); assert.equal(r.state.restarts, 0);
});
test('sin internet cuenta la causa y no reinicia', async () => {
  const r = rig(); await r.look({ dbMs: null, online: false, workAge: 30 }, 6); assert.deepEqual(r.told, ['Se cortó internet']); assert.equal(r.state.restarts, 0); assert.equal((await r.agent.report()).summary, 'Se cortó internet');
});
test('reinicia por lo propio, no más de una vez por hora', async () => {
  const r = rig(); await r.look({ workAge: 9 }, 3); assert.equal(r.state.restarts, 1); await r.look({}); await r.look({ rss: 2e9 }, 3); assert.equal(r.state.restarts, 1);
  await r.look({}); r.clock.t += 3_600_000; await r.look({ rss: 2e9 }, 3); assert.equal(r.state.restarts, 2);
});
test('con poco disco borra solo sus registros viejos', async () => {
  const r = rig(); await r.look({ diskFree: 2e9 }, 3); assert.equal(r.state.freed, 1); assert.equal(judge({ ...fine, diskFree: 5e8 }).find((c) => c.id === 'disco')!.level, 'FALLA');
  const logs = join(dir, 'logs'); await mkdir(logs); for (const f of ['2026-06-01.log', '2026-06-02.log', '2026-06-03.log', 'diario.jsonl', 'otro.log']) await writeFile(join(logs, f), 'abc');
  assert.equal(await dropLogs(logs), 3); await assert.rejects(readFile(join(logs, '2026-06-01.log'))); for (const f of ['2026-06-02.log', 'diario.jsonl', 'otro.log']) await readFile(join(logs, f));
});
test('el diario sigue después de un reinicio', async () => {
  const file = join(dir, 'diario.jsonl'); await rig(file).agent.note('OK', 'El servidor arrancó'); assert.equal((await rig(file).agent.report()).entries[0]!.text, 'El servidor arrancó');
});
