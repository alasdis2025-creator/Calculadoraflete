import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers.ts';

test('la web y la app preguntan si está el servidor, sin sesión', async () => {
  const x = await setup(); try {
    for (const url of ['/health', '/v1/health']) { const r = await x.app.inject({ method: 'GET', url }); assert.deepEqual([r.statusCode, r.json()], [200, { ok: true }]); }
    const real = x.db.query; x.db.query = (async () => { throw new Error('base caída'); }) as typeof real;
    const r = await x.app.inject({ method: 'GET', url: '/v1/health' }); x.db.query = real; assert.deepEqual([r.statusCode, r.json().error.code], [503, 'SIN_SERVIDOR']);
  } finally { await x.close(); }
});
