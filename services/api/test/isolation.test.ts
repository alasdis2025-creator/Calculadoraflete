// Lo que un proveedor puede leer: se recorre toda la API y no puede salir ningún dato de otro.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fullTrip, PASS, setup } from './helpers.ts';
import type { Env } from './helpers.ts';

let e: Env, theirs: string[], foreign: string[];
const token: Record<string, string> = {};
before(async () => {
  e = await setup();
  for (const [u, p] of [['uno', e.prov], ['dos', e.prov2]] as const) await e.ok('admin', 'POST', '/users', { username: u, fullName: `Usuario ${u}`, role: 'PROVEEDOR', providerId: p.id, password: 'clave-de-prueba-1' });
  await e.ok('admin', 'POST', '/tariffs', { pricePerKm: '4800', currency: 'PYG', validFrom: '2026-01-01' });
  await fullTrip(e, { km: 12 }); const other = await fullTrip(e, { who: 'b', km: 14 });
  await e.ok('admin', 'POST', `/chats/${e.prov2.id}/messages`, { id: crypto.randomUUID(), body: 'secreto-para-dos' });
  await e.evaluateAlerts();
  for (const u of ['uno', 'dos']) token[u] = (await e.call(null, 'POST', '/auth/login', { username: u, password: PASS })).body.token;
  foreign = [e.prov2.id, e.b.truck.id, e.b.driver.id, other.id];
  theirs = [...foreign, other.trip.code, 'Transporte Dos', 'BBB222', '80000002-2', 'secreto-para-dos', 'Usuario dos'];
});
after(async () => { await e.close(); });

/** Todas las rutas GET que tiene la API, leídas de ella misma: una nueva entra sola en la prueba. */
function reads(): string[] {
  const out: string[] = [], at: string[] = [];
  for (const line of e.app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^([│├└─\s]*)(\S*)(?: \(([A-Z, ]+)\))?/.exec(line); if (!m?.[2]) continue;
    const depth = m[1]!.length / 4; at.length = depth; at[depth - 1] = m[2];
    if (m[3]?.split(', ').includes('GET')) out.push(at.join(''));
  }
  return [...new Set(out)].filter((r) => r.startsWith('/v1/') && r !== '/v1/live/stream');
}
const as = (u: string, url: string) => e.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token[u]}` } });

test('un usuario de proveedor no lee nada de otro en ninguna consulta', async () => {
  const routes = reads(), open: string[] = [];
  assert.ok(routes.length > 45, `rutas: ${routes.length}`);
  for (const r of routes) {
    const base = r.replace(':z', '6').replace(':x', '20').replace(':y', '36'), urls = base.includes(':id') ? foreign.map((id) => base.replace(':id', id)) : [base, `${base}?providerId=${e.prov2.id}`, `${base}?truckId=${e.b.truck.id}`, `${base}?q=BBB222`];
    for (const u of urls) {
      const a = await as('uno', u);
      assert.ok(a.statusCode < 500, `${u} → ${a.statusCode}`);
      if (a.statusCode === 200) { open.push(r); for (const x of theirs) assert.ok(!a.body.includes(x), `${u} muestra ${x}`); }
      if (base.includes(':id')) assert.notEqual(a.statusCode, 200, u);
    }
  }
  for (const r of ['/v1/live', '/v1/trips', '/v1/reports/trips', '/v1/account', '/v1/chats']) assert.ok(open.includes(r), r);
});
test('y sí lee lo suyo', async () => {
  for (const r of ['/live', '/trips', '/reports/trips', '/account']) { const a = await as('uno', `/v1${r}`); assert.ok(a.body.includes('AAA111'), r); const b = await as('dos', `/v1${r}`); assert.ok(b.body.includes('BBB222') && !b.body.includes('AAA111'), r); }
});
