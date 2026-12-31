import { describe, expect, it } from 'vitest';
import { createApi } from '../src/lib/api.ts';
import { actionLabel } from '../src/lib/diff.ts';
import { can } from '../src/lib/perms.ts';
import { memoryStorage, READ_ONLY } from '../src/lib/preview.ts';
import type { UserRow } from '../src/lib/types.ts';
import { viewable } from '../src/screens/PhoneView.tsx';

describe('vista móvil', () => {
  it('lee, pero no manda ningún cambio', async () => {
    const sent: string[] = [], api = createApi({ getToken: () => 't', onUnauthorized: () => undefined, readOnly: READ_ONLY, fetch: (async (_u: unknown, o: RequestInit) => { sent.push(o.method!); return new Response('{"items":[]}'); }) as typeof fetch });
    await api.get('/live');
    for (const f of [() => api.post('/trips/start'), () => api.patch('/providers/1', {}), () => api.put('/settings/map', {}), () => api.download('/reports/trips/1/pdf', 'x', {})]) await expect(f()).rejects.toMatchObject({ status: 403, code: 'SOLO_LECTURA', message: READ_ONLY });
    expect(sent).toEqual(['GET']);
  });
  it('guarda en memoria, aparte de lo del equipo', () => {
    const s = memoryStorage(); s.setItem('a', '1'); s.setItem('b', '2'); s.removeItem('a');
    expect([s.getItem('a'), s.getItem('b'), s.length, s.key(0)]).toEqual([null, '2', 1, 'b']); s.clear(); expect(s.length).toBe(0);
  });
  it('ofrece las cuentas que entran por el navegador, primero los proveedores', () => {
    const u = (fullName: string, role: UserRow['role'], active = true): UserRow => ({ id: fullName, username: fullName, fullName, role, active });
    expect(viewable([u('Ana', 'OPERADOR'), u('Jefe', 'ADMIN'), u('Chofer', 'CONDUCTOR'), u('Zeta', 'PROVEEDOR'), u('Beta', 'PROVEEDOR'), u('Baja', 'PROVEEDOR', false)]).map((x) => x.fullName)).toEqual(['Chofer', 'Beta', 'Zeta', 'Ana']);
  });
  it('solo para el administrador, y con nombre en la auditoría', () => {
    expect((['ADMIN', 'OPERADOR', 'FINANZAS', 'CONDUCTOR', 'PROVEEDOR'] as const).filter((r) => can(r, 'preview.open'))).toEqual(['ADMIN']);
    expect(actionLabel('VER_COMO')).toBe('Abrió la vista móvil de');
  });
});
