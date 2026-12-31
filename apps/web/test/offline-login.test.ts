import { beforeEach, describe, expect, it } from 'vitest';
import { enroll, enterOffline, keepSeen, revoke } from '../src/lib/offline-login.ts';
import type { Me } from '../src/lib/types.ts';

const m = new Map<string, string>(), box = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
const ana = { id: 'a', username: 'Ana', fullName: 'Ana Ruiz', role: 'PROVEEDOR' } as Me, NOW = Date.now();
beforeEach(() => m.clear());
describe('ingresar sin servidor', () => {
  it('entra con su contraseña y ve lo último; con otra no', async () => {
    await enroll('Ana', 'clave-buena', ana, box, NOW); await keepSeen('Ana', '{"live":1}', box);
    expect(await enterOffline(' ana ', 'clave-buena', box, NOW)).toEqual({ ok: true, user: ana, seen: '{"live":1}' });
    expect(await enterOffline('ana', 'clave-mala', box, NOW)).toEqual({ ok: false, why: 'CLAVE' });
  });
  it('en el equipo no queda la contraseña ni nada legible', async () => {
    await enroll('Ana', 'clave-buena', ana, box, NOW); await keepSeen('Ana', 'chapa ABC123', box); const all = JSON.stringify([...m]);
    for (const x of ['clave-buena', 'Ana Ruiz', 'ABC123', 'PROVEEDOR']) expect(all).not.toContain(x);
  });
  it('la primera vez, pasado un mes o si le quitaron el acceso, hace falta conexión', async () => {
    expect(await enterOffline('ana', 'x', box, NOW)).toEqual({ ok: false, why: 'NUNCA' });
    await enroll('Ana', 'c', ana, box, NOW - 31 * 86_400_000); expect(await enterOffline('ana', 'c', box, NOW)).toEqual({ ok: false, why: 'NUNCA' });
    await enroll('Ana', 'c', ana, box, NOW); revoke('ana', box); expect(m.size).toBe(0);
  });
  it('lo de otra persona no se guarda con mi llave', async () => { await enroll('Ana', 'c', ana, box, NOW); await keepSeen('beto', 'x', box); expect([...m.keys()].some((k) => k.endsWith('beto'))).toBe(false); });
});
