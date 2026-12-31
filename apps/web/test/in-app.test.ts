import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/lib/api.ts';
import { gpsHelp } from '../src/lib/gps-ready.ts';
import { appSecret, appSession, toBase64, type Bridge } from '../src/lib/in-app.ts';
import { stackOf } from '../src/ui/toast.tsx';

const bridge = (o: Partial<Bridge>): Bridge => ({ sesion: () => '', clave: () => '', cambio() {}, lista() {}, gps() {}, pantalla() {}, guardar: () => 'abierto', ...o });
afterEach(() => { vi.unstubAllGlobals(); });

describe('el panel dentro de la app', () => {
  it('toma la sesión que le entrega el teléfono, y nada si no la hay', () => {
    expect(appSession(bridge({ sesion: () => JSON.stringify({ token: 't', expiresAt: '', user: { id: '1' } }) }))?.token).toBe('t');
    for (const x of ['', 'x', '{}', 'null']) expect(appSession(bridge({ sesion: () => x }))).toBeNull();
    expect(appSession(null)).toBeNull();
  });
  it('sin usuario y contraseña completos no intenta nada', () => {
    expect(appSecret(bridge({ clave: () => '{"username":"a","password":"b"}' }))).toEqual({ username: 'a', password: 'b' });
    for (const x of ['', '{"username":"a"}']) expect(appSecret(bridge({ clave: () => x }))).toBeNull();
  });
  it('un archivo grande llega igual, byte por byte', async () => {
    const bytes = Uint8Array.from({ length: 100_001 }, (_, i) => (i * 7) % 256);
    expect(Buffer.from(await toBase64(new Blob([bytes])), 'base64').equals(Buffer.from(bytes))).toBe(true);
  });
  it('un reporte lo guarda el teléfono, con su nombre', async () => {
    const save = vi.fn(async (_: Blob, _n: string) => {});
    const api = createApi({ getToken: () => 't', onUnauthorized() {}, save, fetch: async () => new Response('pdf', { headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="RP-000001.pdf"' } }) });
    await api.download('/x', 'otro.pdf');
    expect(save.mock.calls[0]![1]).toBe('RP-000001.pdf'); expect(save.mock.calls[0]![0].type).toBe('application/pdf');
  });
  it('el GPS se resuelve con el botón, sin mandar a buscar en el navegador', () => {
    expect(gpsHelp('PERMISO', 'Android', true).action).toBe('Permitir');
    expect(gpsHelp('PERMISO', 'Android').how).toContain('Candado');
  });
});
describe('avisos apilados', () => {
  it('lo urgente adelante, y después lo último', () => {
    expect(stackOf([{ id: 1 }, { id: 2, urgent: true }, { id: 3 }] as { id: number; urgent?: boolean }[]).map((x) => x.id)).toEqual([2, 3, 1]);
  });
});
