import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PASS, setup } from './helpers.ts';

const VERCEL = 'https://alasfleet.vercel.app';
let e: Awaited<ReturnType<typeof setup>>, base = '';
before(async () => { e = await setup(null, { webOrigins: [VERCEL] }); base = await e.app.listen({ port: 0, host: '127.0.0.1' }); });
after(async () => { await e.close(); });
const ask = (origin: string, method = 'POST') => fetch(`${base}/v1/auth/login`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' } });

test('el panel de Vercel puede hablar con el servidor; otra página no', async () => {
  for (const m of ['POST', 'PATCH', 'PUT']) { const r = await ask(VERCEL, m); assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), VERCEL); assert.match(r.headers.get('access-control-allow-methods')!, new RegExp(m)); assert.equal(r.headers.get('access-control-allow-credentials'), null); }
  assert.equal((await ask('https://otra.example')).headers.get('access-control-allow-origin'), null);
  // Un error también se tiene que poder leer: si no, en vez del motivo se vería "sin conexión".
  const bad = await fetch(`${base}/v1/auth/login`, { method: 'POST', headers: { origin: VERCEL, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nadie', password: 'x' }) });
  assert.equal(bad.status, 401); assert.equal(bad.headers.get('access-control-allow-origin'), VERCEL); assert.match(bad.headers.get('access-control-expose-headers')!, /content-disposition.*date/);
  assert.equal((await fetch(`${base}/v1/live`, { headers: { origin: VERCEL } })).headers.get('access-control-allow-origin'), VERCEL);
});

test('el canal en vivo también lleva el permiso', async () => {
  const { token } = (await e.call(null, 'POST', '/auth/login', { username: 'admin', password: PASS })).body, stop = new AbortController(), r = await fetch(`${base}/v1/live/stream`, { headers: { origin: VERCEL, authorization: `Bearer ${token}` }, signal: stop.signal });
  assert.equal(r.status, 200); assert.equal(r.headers.get('access-control-allow-origin'), VERCEL); assert.equal(r.headers.get('content-type'), 'text/event-stream'); stop.abort();
});

test('sin la lista, ninguna otra dirección entra', async () => {
  const x = await setup(); try { const r = await x.app.inject({ method: 'GET', url: '/v1/app/android', headers: { origin: VERCEL } }); assert.equal(r.headers['access-control-allow-origin'], undefined); } finally { await x.close(); }
});

test('un pedido vacío que llega en trozos, como los manda el túnel, vale igual', async () => {
  const { request } = await import('node:http'), { token } = (await e.call(null, 'POST', '/auth/login', { username: 'admin', password: PASS })).body;
  const post = (body: string) => new Promise<number>((ok, no) => { const q = request(`${base}/v1/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'transfer-encoding': 'chunked' } }, (r) => { r.resume(); ok(r.statusCode!); }); q.on('error', no); q.end(body); });
  assert.equal(await post('algo'), 415);
  assert.equal(await post(''), 200);
  assert.equal((await e.call(token, 'GET', '/live')).status, 401);
});
