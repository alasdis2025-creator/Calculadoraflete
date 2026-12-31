export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = 'ApiError'; this.status = status; this.code = code; }
}
export type Params = Record<string, string | number | boolean | null | undefined>;

const BY_STATUS: Record<number, string> = {
  400: 'Hay datos que no son válidos.',
  401: 'Tu sesión venció.',
  403: 'No tenés permiso.',
  404: 'No se encontró.',
  409: 'Los datos cambiaron. Actualizá la pantalla.',
  413: 'Envío demasiado grande.',
  429: 'Demasiados intentos. Esperá un momento.',
};
export const NO_NETWORK = 'No disponible por el momento. Probá en un rato.';
export const TIMEOUT = 'Tardó demasiado. Probá de nuevo.';

/** Mensaje para mostrar de cualquier error. Nunca deja pasar textos internos en inglés. */
export const errorText = (e: unknown): string => (e instanceof ApiError ? e.message : 'Algo salió mal.');

/** No contestó el servidor: sin red, a destiempo, o una página del camino (el túnel, Vercel) en su lugar. El servidor siempre dice por qué. */
export const noAnswer = (e: unknown): boolean => e instanceof ApiError && (['SIN_RED', 'TIEMPO', 'SIN_SERVIDOR'].includes(e.code) || e.code.startsWith('HTTP_'));

export async function toApiError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null) as { error?: { code?: unknown; message?: unknown } } | null;
  // El servidor siempre explica sus errores. Un 404 mudo es de la página: no hay servidor detrás.
  if (res.status === 404 && !body?.error) return new ApiError(404, 'SIN_SERVIDOR', NO_NETWORK);
  const code = typeof body?.error?.code === 'string' ? body.error.code : `HTTP_${res.status}`;
  // En un 5xx el detalle es interno: se muestra siempre el texto propio.
  const own = BY_STATUS[res.status] ?? (res.status >= 500 ? NO_NETWORK : 'No se pudo completar.');
  // DATO_INVALIDO trae nombres de campos del sistema ("reason: ..."): tampoco es para mostrar.
  const message = res.status < 500 && code !== 'DATO_INVALIDO' && typeof body?.error?.message === 'string' && body.error.message ? body.error.message : own;
  return new ApiError(res.status, code, message);
}

/** Dónde está el servidor. Vacío = en la misma dirección que el panel. En Vercel se completa con VITE_API_URL. */
export const SERVER: string = ((import.meta.env['VITE_API_URL'] as string | undefined) ?? '').trim().replace(/\/+$/, '');

export function buildUrl(path: string, params?: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return `${SERVER}/v1${path}${s ? `?${s}` : ''}`;
}

interface Once { key?: string; timeoutMs?: number }
export interface ApiDeps {
  getToken: () => string | null;
  onUnauthorized: () => void;
  /** Entró sin servidor y todavía no se confirmó: lo que mande ahora espera, no es un rechazo. */
  awaiting?: () => boolean;
  /** Contestó el servidor, o no. */
  onAnswer?: (ok: boolean) => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Texto con el que se rechaza todo lo que no sea leer. */
  readOnly?: string | undefined;
  /** Dónde queda un archivo bajado. Sin esto, lo baja el navegador. */
  save?: (file: Blob, name: string) => Promise<void>;
  /** Dónde se recuerda la diferencia de reloj: al recargar sin señal hace falta desde el primer punto. */
  clock?: { get(): number; set(ms: number): void };
}
export function createApi(deps: ApiDeps) {
  const doFetch: typeof fetch = (i, o) => (deps.fetch ?? fetch)(i, o);
  /** Diferencia entre el reloj del servidor y el de esta computadora, para que "hace 5 min" sea cierto aunque la PC esté mal de hora. */
  let clockOffset = deps.clock?.get() ?? 0;
  const setClock = (ms: number) => { if (Math.abs(ms - clockOffset) > 1_000 || (ms === 0 && clockOffset !== 0)) deps.clock?.set(ms); clockOffset = ms; };

  async function raw(method: string, path: string, o: { params?: Params | undefined; body?: unknown; signal?: AbortSignal | undefined; timeoutMs?: number | null | undefined; /** Con clave, el servidor lo aplica una sola vez aunque llegue repetido. */ key?: string | undefined } = {}): Promise<Response> {
    if (deps.readOnly && method !== 'GET') throw new ApiError(403, 'SOLO_LECTURA', deps.readOnly);
    const token = deps.getToken();
    const limit = o.timeoutMs === null ? null : AbortSignal.timeout(o.timeoutMs ?? deps.timeoutMs ?? 30_000);
    const signals = [o.signal, limit].filter((s): s is AbortSignal => !!s);
    let res: Response;
    try {
      res = await doFetch(buildUrl(path, o.params), {
        method, cache: 'no-store',
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.key ? { 'idempotency-key': o.key } : {}) },
        ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
        ...(signals.length ? { signal: AbortSignal.any(signals) } : {}),
      });
    } catch (e) {
      if (o.signal?.aborted) throw e;
      deps.onAnswer?.(false);
      throw limit?.aborted ? new ApiError(0, 'TIEMPO', TIMEOUT) : new ApiError(0, 'SIN_RED', NO_NETWORK);
    }
    const d = Date.parse(res.headers.get('date') ?? '');
    if (!Number.isNaN(d) && Math.abs(d - Date.now()) > 2_000) setClock(d - Date.now()); else if (!Number.isNaN(d)) setClock(0);
    if (!res.ok) {
      const err = await toApiError(res);
      deps.onAnswer?.(!noAnswer(err));
      // Un 401 con sesión abierta es sesión vencida; en el ingreso es una clave equivocada.
      if (res.status === 401 && token) deps.onUnauthorized();
      else if (res.status === 401 && err.code !== 'CREDENCIALES' && deps.awaiting?.()) throw new ApiError(0, 'SIN_RED', NO_NETWORK);
      throw err;
    }
    deps.onAnswer?.(true);
    return res;
  }
  async function json<T>(method: string, path: string, o?: Parameters<typeof raw>[2]): Promise<T> {
    const res = await raw(method, path, o);
    const text = await res.text();
    if (!text) return undefined as T;
    try { return JSON.parse(text) as T; } catch { throw new ApiError(res.status, 'RESPUESTA_INVALIDA', 'Respuesta no válida del servidor.'); }
  }
  return {
    now: () => Date.now() + clockOffset,
    get: <T>(path: string, params?: Params, signal?: AbortSignal) => json<T>('GET', path, { params, signal }),
    post: <T>(path: string, body: unknown = {}, o: Once = {}) => json<T>('POST', path, { body, ...o }),
    patch: <T>(path: string, body: unknown, o: Once = {}) => json<T>('PATCH', path, { body, ...o }),
    remove: <T>(path: string) => json<T>('DELETE', path),
    put: <T>(path: string, body: unknown) => json<T>('PUT', path, { body }),
    stream: (path: string, signal: AbortSignal) => raw('GET', path, { signal, timeoutMs: null }),
    /** Recorre todas las páginas. Para listas cortas (proveedores, camiones): corta en 25 páginas de 200. */
    async all<T>(path: string, params?: Params, signal?: AbortSignal): Promise<T[]> {
      const out: T[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 25; i++) {
        const page: { items: T[]; nextCursor?: string | null } = await json('GET', path, { params: { ...params, limit: 200, cursor }, signal });
        out.push(...page.items);
        cursor = page.nextCursor ?? null;
        if (!cursor) return out;
      }
      throw new ApiError(0, 'DEMASIADOS', 'Demasiados resultados. Achicá el período.');
    },
    async download(path: string, fallbackName: string, body?: unknown): Promise<void> {
      const res = await raw(body === undefined ? 'GET' : 'POST', path, { timeoutMs: 120_000, ...(body === undefined ? {} : { body }) });
      const name = /filename="?([^";]+)"?/i.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
      if (deps.save) return deps.save(await res.blob(), name);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  };
}
export type Api = ReturnType<typeof createApi>;
