import type { FetchLike, HttpOptions, LatLon, RoutingErrorCode, RoutingFailure } from './types.ts';

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_SNAP_M = 2_000;

export function fail(code: RoutingErrorCode, message: string): RoutingFailure {
  return { error: { code, message } };
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Número finito y no negativo; cualquier otra cosa invalida la respuesta. */
export function isAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

export function isLatLon(lat: unknown, lon: unknown): boolean {
  return typeof lat === 'number' && typeof lon === 'number' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

export function checkPoints(points: LatLon[]): RoutingFailure | null {
  if (points.length < 2) return fail('ENTRADA_INVALIDA', 'Se necesitan al menos dos puntos.');
  if (!points.every((p) => isLatLon(p.lat, p.lon))) return fail('ENTRADA_INVALIDA', 'Hay coordenadas fuera de rango.');
  return null;
}

/**
 * Pide JSON con límite de tiempo, que cubre también la lectura del cuerpo. No sigue redirecciones: las
 * coordenadas de los viajes no tienen que terminar en un servidor distinto del configurado.
 */
export async function requestJson(
  opts: HttpOptions, path: string, body?: unknown,
): Promise<{ status: number; ok: boolean; json: unknown } | RoutingFailure> {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await doFetch(opts.baseUrl.replace(/\/+$/, '') + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
    });
    const text = await res.text();
    try {
      return { status: res.status, ok: res.ok, json: JSON.parse(text) as unknown };
    } catch {
      return res.ok
        ? fail('RESPUESTA_INVALIDA', 'El motor de rutas no devolvió JSON.')
        : fail('RECHAZADO', `El motor de rutas respondió HTTP ${res.status}.`);
    }
  } catch {
    return signal.aborted
      ? fail('TIEMPO_AGOTADO', 'El motor de rutas no respondió a tiempo.')
      : fail('RED', 'No se pudo conectar con el motor de rutas.');
  }
}
