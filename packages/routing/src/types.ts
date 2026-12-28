export interface LatLon { lat: number; lon: number; }

/** Punto de una traza GPS ya validada por el motor de `@alas/core/gps`. */
export interface TracePoint extends LatLon {
  /** Segundos UNIX del dispositivo. */
  timeS?: number;
  accuracyM?: number | null;
}

/** GeoJSON: coordenadas en orden [lon, lat]. */
export type RouteGeometry =
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] };

export type RoutingSource = 'VALHALLA' | 'OSRM';

export type RoutingErrorCode =
  /** No hay motor de rutas instalado. La distancia planificada queda como "No disponible". */
  | 'NO_CONFIGURADO'
  | 'ENTRADA_INVALIDA'
  /** El motor respondió que no existe camino, o que un punto está lejos de toda ruta conocida. */
  | 'SIN_RUTA'
  | 'TRAZA_EXTENSA'
  | 'TIEMPO_AGOTADO'
  | 'RED'
  /** El motor rechazó el pedido (HTTP 4xx/5xx) por otro motivo. */
  | 'RECHAZADO'
  | 'RESPUESTA_INVALIDA';

export interface RoutingFailure { error: { code: RoutingErrorCode; message: string } }

export interface RouteResult {
  /** Metros por la red vial, según el motor. */
  distanceM: number;
  durationS: number;
  geometry: RouteGeometry;
  source: RoutingSource;
}

export interface MatchResult extends RouteResult {
  /** false = la traza no se pudo ajustar entera a la red vial. `distanceM` suma solo lo ajustado. */
  complete: boolean;
}

/** Una falla se devuelve como valor. Ningún proveedor sustituye la ruta por una línea recta. */
export interface RoutingProvider {
  readonly name: RoutingSource | 'NO_CONFIGURADO';
  route(points: LatLon[]): Promise<RouteResult | RoutingFailure>;
  matchTrace?(points: TracePoint[]): Promise<MatchResult | RoutingFailure>;
}

export type FetchLike = (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: 'error' }) =>
  Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface HttpOptions {
  /** Dirección del servidor propio, por ejemplo http://10.0.0.5:8002. */
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Un punto a más de esto de la red vial es un error, no una ruta aproximada. */
  maxSnapM?: number;
}
