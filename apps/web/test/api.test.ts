import { describe, expect, it, vi } from 'vitest';
import { ApiError, buildUrl, createApi, errorText, NO_NETWORK, TIMEOUT } from '../src/lib/api.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const make = (reply: (url: string, init: RequestInit) => Response | Promise<Response>, token: string | null = 'tok', timeoutMs = 1000) => {
  const fetchFn = vi.fn(async (u: unknown, i?: RequestInit) => reply(String(u), i ?? {})), onUnauthorized = vi.fn();
  return { api: createApi({ getToken: () => token, onUnauthorized, fetch: fetchFn as unknown as typeof fetch, timeoutMs }), fetchFn, onUnauthorized };
};
const caught = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ApiError; } throw new Error('tenía que fallar'); };

describe('cliente de la API', () => {
  it('arma la dirección sin filtros vacíos', () => { expect(buildUrl('/trips', { q: 'a b&c', status: '', truckId: null, open: false, limit: 5 })).toBe('/v1/trips?q=a+b%26c&open=false&limit=5'); });
  it('manda el token en la cabecera y el cuerpo en JSON', async () => {
    const { api, fetchFn } = make(() => json({ ok: 1 }));
    await expect(api.post('/x', { a: 1 })).resolves.toEqual({ ok: 1 });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('/v1/x'); expect(init!.headers).toMatchObject({ authorization: 'Bearer tok', 'content-type': 'application/json' }); expect(init!.body).toBe('{"a":1}');
  });
  it('muestra el mensaje del servidor en un conflicto', async () => {
    const e = await caught(make(() => json({ error: { code: 'MISMA_PERSONA', message: 'La tiene que aprobar otra persona.' } }, 409)).api.post('/x'));
    expect(e).toBeInstanceOf(ApiError); expect(e.code).toBe('MISMA_PERSONA'); expect(errorText(e)).toBe('La tiene que aprobar otra persona.');
  });
  it('no muestra detalles internos en un error 500 ni en un dato inválido', async () => {
    expect(errorText(await caught(make(() => json({ error: { code: 'X', message: 'relation does not exist' } }, 500)).api.get('/x')))).toMatch(/No disponible por el momento/);
    expect(errorText(await caught(make(() => json({ error: { code: 'DATO_INVALIDO', message: 'reason: Too small' } }, 400)).api.get('/x')))).toMatch(/datos que no son válidos/);
    expect(errorText(new TypeError('x is undefined'))).toBe('Algo salió mal.');
  });
  it('una respuesta de error sin JSON también se entiende', async () => { expect(errorText(await caught(make(() => new Response('<html>', { status: 502 })).api.get('/x')))).toMatch(/No disponible por el momento/); });
  it('401 con sesión cierra la sesión; en el ingreso no', async () => {
    const a = make(() => json({ error: { code: 'SESION', message: 'Venció' } }, 401)); await caught(a.api.get('/x')); expect(a.onUnauthorized).toHaveBeenCalledOnce();
    const b = make(() => json({ error: { code: 'CREDENCIALES', message: 'Usuario o contraseña incorrectos.' } }, 401), null); const e = await caught(b.api.post('/auth/login')); expect(b.onUnauthorized).not.toHaveBeenCalled(); expect(e.message).toBe('Usuario o contraseña incorrectos.');
  });
  it('distingue sin red de servidor lento', async () => {
    expect((await caught(make(() => { throw new TypeError('fetch failed'); }).api.get('/x'))).message).toBe(NO_NETWORK);
    const slow = make((_u, i) => new Promise((_r, no) => { i.signal!.addEventListener('abort', () => no(i.signal!.reason)); }), 'tok', 20);
    expect((await caught(slow.api.get('/x'))).message).toBe(TIMEOUT);
  });
  it('una respuesta que no es JSON avisa en vez de romperse', async () => { expect((await caught(make(() => new Response('hola')).api.get('/x'))).code).toBe('RESPUESTA_INVALIDA'); });
  it('junta todas las páginas', async () => {
    const { api, fetchFn } = make((u) => (u.includes('cursor=2') ? json({ items: [3], nextCursor: null }) : json({ items: [1, 2], nextCursor: '2' })));
    await expect(api.all('/p')).resolves.toEqual([1, 2, 3]); expect(fetchFn).toHaveBeenCalledTimes(2);
  });
  it('corrige la hora con el reloj del servidor', async () => {
    const { api } = make(() => new Response('{}', { headers: { date: new Date(Date.now() + 3_600_000).toUTCString() } }));
    await api.get('/x'); expect(api.now() - Date.now()).toBeGreaterThan(3_590_000);
  });
});

it('un 404 sin explicación es que no hay servidor; con explicación, se muestra la suya', async () => {
  const { NO_NETWORK, toApiError } = await import('../src/lib/api.ts');
  expect((await toApiError(new Response('The page could not be found', { status: 404 }))).message).toBe(NO_NETWORK);
  expect((await toApiError(new Response(JSON.stringify({ error: { code: 'NO_ENCONTRADO', message: 'No existe.' } }), { status: 404 }))).message).toBe('No existe.');
});
it('quien entró sin servidor y aún no se confirmó: un 401 es esperar, no un rechazo', async () => {
  const { createApi } = await import('../src/lib/api.ts'), out: string[] = [], fetchFn = (async () => new Response(JSON.stringify({ error: { code: 'NO_AUTENTICADO', message: 'x' } }), { status: 401 })) as unknown as typeof fetch;
  const go = async (awaiting: boolean) => { try { await createApi({ fetch: fetchFn, getToken: () => null, onUnauthorized: () => { out.push('afuera'); }, awaiting: () => awaiting }).post('/x', {}); } catch (e) { return (e as { code: string }).code; } return null; };
  expect([await go(true), await go(false)]).toEqual(['SIN_RED', 'NO_AUTENTICADO']); expect(out).toEqual([]);
});
