import type { TrackingConfig } from '@alas/core/types';
import { AppError } from '../data/store.ts';
import type { HttpReply } from '../data/sync.ts';
import { API_URL, REQUEST_TIMEOUT_MS } from './config.ts';
import { link } from './link.ts';

export interface Truck { id: string; plate: string; brand: string | null; model: string | null; vehicleType: string; odometerRefKm: number | null; /** Un servidor anterior no los manda. */ size?: string; /** El que suele llevar. */ mine?: boolean; /** En viaje con otro conductor. */ inUse?: boolean }
export interface Place { id: string; name: string; kind: string; lat: number; lon: number; radiusM: number }
export interface ServerTrip { id: string; code: string; status: string; truckId: string; plate: string; truckName?: string | null; driverId: string; originName: string | null; destinationName: string | null; destinationLat?: number | null; destinationLon?: number | null; scheduledFor: string | null; startedAt: string | null; odometerStartKm: number | null }
export interface Bootstrap { driver: { id: string; fullName: string; providerName: string }; trucks: Truck[]; places: Place[]; plannedTrips: ServerTrip[]; activeTrip: ServerTrip | null; config: TrackingConfig; /** false: los km salen del GPS y no se pide el odómetro. */ odometer?: boolean }

/** Lanza solo si no hubo respuesta. */
export async function http(method: 'GET' | 'POST', path: string, o: { token?: string | null; body?: unknown; timeoutMs?: number } = {}): Promise<HttpReply> {
  if (!API_URL) throw new AppError('SIN_SERVIDOR', 'App sin servidor. Avisá a la oficina.');
  if (!__DEV__ && !API_URL.startsWith('https://')) throw new AppError('SIN_HTTPS', 'Servidor no seguro. Avisá a la oficina.');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), o.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const r = await fetch(`${API_URL}/v1${path}`, {
      method, signal: abort.signal,
      headers: { Accept: 'application/json', ...(o.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    });
    const text = await r.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* no es del servidor de ALAS */ }
    link.heard(body !== null && ![502, 503, 504].includes(r.status));
    return { status: r.status, body };
  } catch (e) { link.heard(false); throw e; } finally { clearTimeout(timer); }
}

const AWAY = 'No disponible por el momento. Probá en un rato.';
/** Para las pantallas: devuelve el dato o lanza un error con un mensaje que se puede mostrar. */
export async function call<T>(method: 'GET' | 'POST', path: string, o: { token?: string | null; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  let r: HttpReply;
  try { r = await http(method, path, o); } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('SIN_RED', AWAY);
  }
  // Contestó otro en su lugar: el servidor no está.
  if (r.body === null || [502, 503, 504].includes(r.status)) throw new AppError('SIN_RED', AWAY);
  if (r.status >= 200 && r.status < 300 && r.body !== null) return r.body as T;
  const err = (r.body as { error?: { code?: string; message?: string } } | null)?.error;
  throw new AppError(r.status === 401 && err?.code !== 'CREDENCIALES' ? 'SESION' : err?.code ?? 'ERROR', err?.message ?? 'No se pudo. Probá de nuevo.');
}
