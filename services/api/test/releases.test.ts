// La app Android: publicar, bajar y retirar versiones.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { apk, certificate } from './apk-fixture.ts';
import { setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, dir: string;
const ALAS = certificate('ALAS'), TYPE = 'application/vnd.android.package-archive';
const send = (file: Buffer, who: string | null = 'admin', notes = '') => e.call(who, 'POST', `/app/releases${notes && `?notes=${encodeURIComponent(notes)}`}`, file, { 'content-type': TYPE });
const refuse = async (file: Buffer, status: number, code: string) => { const r = await send(file); assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.error.code, code); };
const latest = async () => (await e.call(null, 'GET', '/app/android')).body.release;
before(async () => { dir = await mkdtemp(join(tmpdir(), 'alas-app-')); e = await setup(null, { appDir: dir }); });
after(async () => { await e.close(); await rm(dir, { recursive: true, force: true }); });

test('sin versiones publicadas no hay nada que bajar', async () => {
  assert.equal(await latest(), null); assert.equal((await e.call(null, 'GET', '/app/android/download')).status, 404);
});
test('solo el administrador publica', async () => {
  const f = apk({ cert: ALAS, code: 1 });
  for (const who of ['oper', 'fin', 'chofer']) { assert.equal((await send(f, who)).status, 403); assert.equal((await e.call(who, 'GET', '/app/releases')).status, 403); }
  assert.equal((await send(f, null)).status, 401); assert.deepEqual(await readdir(dir).catch(() => []), []);
});
test('publica, se baja sin ingresar y queda en la auditoría', async () => {
  const f = apk({ cert: ALAS, code: 2, name: '1.0.0', padding: 200_000 }), r = await send(f, 'admin', 'Primera versión');
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.versionCode, r.body.versionName, r.body.sizeBytes, r.body.notes, r.body.active], [2, '1.0.0', f.length, 'Primera versión', true]);
  assert.equal(r.body.sha256, createHash('sha256').update(f).digest('hex'));
  const now = await latest(); assert.equal(now.versionCode, 2); assert.ok(!('createdBy' in now) && !('signer' in now));
  const d = await e.app.inject({ url: '/v1/app/android/download' }); assert.equal(d.statusCode, 200); assert.ok(d.rawPayload.equals(f)); assert.equal(d.headers['content-type'], TYPE); assert.match(String(d.headers['content-disposition']), /ALAS-Fleet-1\.0\.0\.apk/);
  const rest = await e.app.inject({ url: '/v1/app/android/download', headers: { range: 'bytes=150000-' } }); assert.equal(rest.statusCode, 206); assert.ok(rest.rawPayload.equals(f.subarray(150_000))); assert.equal(rest.headers['content-range'], `bytes 150000-${f.length - 1}/${f.length}`);
  assert.equal((await e.app.inject({ url: '/v1/app/android/download', headers: { range: 'bytes=999999999-' } })).statusCode, 416);
  // Cambió la versión a mitad de la descarga: se manda entera, no se pegan dos archivos.
  assert.equal((await e.app.inject({ url: '/v1/app/android/download', headers: { range: 'bytes=10-', 'if-range': '"otra"' } })).statusCode, 200);
  const [log] = (await e.ok('admin', 'GET', '/audit?entity=app_releases')).items; assert.equal(log.action, 'PUBLICAR_APP'); assert.equal(log.after.versionName, '1.0.0');
});
test('no acepta otra app, otra firma, una versión vieja ni algo que no es un APK', async () => {
  await refuse(apk({ cert: ALAS, code: 9, pkg: 'com.otra.app' }), 400, 'OTRA_APP'); await refuse(apk({ cert: certificate('Android Debug'), code: 9 }), 400, 'FIRMA_DE_PRUEBA'); await refuse(apk({ cert: null, code: 9 }), 400, 'SIN_FIRMA');
  await refuse(apk({ cert: certificate('ALAS'), code: 9 }), 409, 'OTRA_FIRMA'); await refuse(apk({ cert: ALAS, code: 2 }), 409, 'VERSION_VIEJA'); await refuse(Buffer.from('hola'), 400, 'APK_INVALIDO');
  // Cortado en cualquier punto o con basura adentro: error claro, nunca una caída.
  const f = apk({ cert: ALAS, code: 9 }); for (let n = 0; n < f.length; n += 97) await refuse(f.subarray(0, n), 400, 'APK_INVALIDO');
  for (let i = 0; i < 60; i++) { const x = Buffer.from(f), at = 100 + (i * 7919) % (x.length - 100); x[at] = x[at]! ^ 0xff; const s = (await send(x)).status; assert.ok(s < 500, `byte ${at}: ${s}`); if (s === 200) await e.db.query('delete from app_releases where version_code <> 2'); }
  assert.equal((await e.call('admin', 'POST', '/app/releases', { a: 1 })).status, 400); assert.equal((await readdir(dir)).filter((x) => x.endsWith('.part')).length, 0);
});
test('una versión nueva reemplaza a la anterior; si se retira, vuelve la anterior', async () => {
  const r = await send(apk({ cert: ALAS, code: 11, utf8: true, stored: true })); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal((await latest()).versionName, '1.11');
  await e.ok('admin', 'PATCH', `/app/releases/${r.body.id}`, { active: false }); assert.equal((await latest()).versionCode, 2);
  // Hay teléfonos que ya la tienen: el número no se reusa.
  await refuse(apk({ cert: ALAS, code: 11 }), 409, 'VERSION_VIEJA');
  await e.ok('admin', 'PATCH', `/app/releases/${r.body.id}`, { active: true }); assert.equal((await latest()).versionCode, 11);
  assert.equal((await e.call('oper', 'PATCH', `/app/releases/${r.body.id}`, { active: false })).status, 403);
});
test('desde la vista móvil no se publica', async () => {
  const p = await e.ok('admin', 'POST', `/users/${e.users['admin']}/preview`), r = await e.call(null, 'POST', '/app/releases', apk({ cert: ALAS, code: 30 }), { authorization: `Bearer ${p.token}`, 'content-type': TYPE });
  assert.equal(r.status, 403);
});
