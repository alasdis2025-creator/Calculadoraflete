import { checkPoints, DEFAULT_MAX_SNAP_M, fail, isAmount, isLatLon, isRecord, requestJson } from './http.ts';
import type { HttpOptions, LatLon, MatchResult, RouteResult, RoutingFailure, RoutingProvider, TracePoint } from './types.ts';

export interface OsrmOptions extends HttpOptions {
  /** Nombre del perfil en la URL. El perfil real es el que se usó al generar el grafo. */
  profile?: string;
  /** Igual que `--max-matching-size` de osrm-routed. */
  maxTracePoints?: number;
}

interface Route { distanceM: number; durationS: number; line: [number, number][]; }

function readRoute(v: unknown): Route | null {
  if (!isRecord(v) || !isAmount(v['distance']) || !isAmount(v['duration'])) return null;
  const g = v['geometry'];
  if (!isRecord(g) || g['type'] !== 'LineString' || !Array.isArray(g['coordinates'])) return null;
  const line = g['coordinates'] as unknown[];
  if (line.length < 2 || !line.every((c) => Array.isArray(c) && isLatLon(c[1], c[0]))) return null;
  return { distanceM: v['distance'], durationS: v['duration'], line: line as [number, number][] };
}

export class OsrmProvider implements RoutingProvider {
  readonly name = 'OSRM';
  readonly #opts: OsrmOptions;

  constructor(opts: OsrmOptions) { this.#opts = opts; }

  async route(points: LatLon[]): Promise<RouteResult | RoutingFailure> {
    const invalid = checkPoints(points);
    if (invalid) return invalid;
    const json = await this.#request('route', points, { overview: 'full', geometries: 'geojson', steps: 'false', alternatives: 'false' });
    if (isFailure(json)) return json;
    const { waypoints, routes } = json;
    const route = Array.isArray(routes) ? readRoute(routes[0]) : null;
    if (!route || !Array.isArray(waypoints) || waypoints.length !== points.length) return invalidResponse();
    // OSRM acerca cada punto a la calle más próxima aunque esté a kilómetros: hay que controlarlo acá.
    const maxSnapM = this.#opts.maxSnapM ?? DEFAULT_MAX_SNAP_M;
    for (const w of waypoints as unknown[]) {
      if (!isRecord(w) || !isAmount(w['distance'])) return invalidResponse();
      if (w['distance'] > maxSnapM) return fail('SIN_RUTA', `Un punto está a ${Math.round(w['distance'])} m de la ruta más cercana del mapa.`);
    }
    return { distanceM: route.distanceM, durationS: route.durationS, geometry: { type: 'LineString', coordinates: route.line }, source: 'OSRM' };
  }

  async matchTrace(points: TracePoint[]): Promise<MatchResult | RoutingFailure> {
    const invalid = checkPoints(points);
    if (invalid) return invalid;
    const max = this.#opts.maxTracePoints ?? 100;
    if (points.length > max) return fail('TRAZA_EXTENSA', `La traza tiene ${points.length} puntos y el servidor OSRM acepta ${max}.`);
    const params: Record<string, string> = { overview: 'full', geometries: 'geojson', steps: 'false', tidy: 'true' };
    // OSRM exige marcas de tiempo estrictamente crecientes; si no lo son, ajusta sin ellas.
    const times = points.map((p) => (p.timeS === undefined ? NaN : Math.round(p.timeS)));
    if (times.every((t, i) => Number.isFinite(t) && (i === 0 || t > times[i - 1]!))) params['timestamps'] = times.join(';');
    if (points.every((p) => p.accuracyM != null)) params['radiuses'] = points.map((p) => Math.max(1, Math.round(p.accuracyM!))).join(';');
    const json = await this.#request('match', points, params);
    if (isFailure(json)) return json;
    const matchings = Array.isArray(json['matchings']) ? json['matchings'].map(readRoute) : [];
    const { tracepoints } = json;
    if (matchings.length === 0 || matchings.some((m) => m === null) || !Array.isArray(tracepoints)) return invalidResponse();
    const parts = matchings as Route[];
    return {
      distanceM: parts.reduce((s, m) => s + m.distanceM, 0),
      durationS: parts.reduce((s, m) => s + m.durationS, 0),
      geometry: parts.length === 1
        ? { type: 'LineString', coordinates: parts[0]!.line }
        : { type: 'MultiLineString', coordinates: parts.map((m) => m.line) },
      source: 'OSRM',
      // Los puntos atípicos descartados en el medio no cortan la traza; perder una punta sí la deja incompleta.
      complete: parts.length === 1 && tracepoints[0] !== null && tracepoints.at(-1) !== null,
    };
  }

  async #request(service: 'route' | 'match', points: LatLon[], params: Record<string, string>): Promise<Record<string, unknown> | RoutingFailure> {
    const coords = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const query = Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&');
    const res = await requestJson(this.#opts, `/${service}/v1/${encodeURIComponent(this.#opts.profile ?? 'driving')}/${coords}?${query}`);
    if ('error' in res) return res;
    const json = res.json;
    if (!isRecord(json) || typeof json['code'] !== 'string') {
      return res.ok ? invalidResponse() : fail('RECHAZADO', `OSRM respondió HTTP ${res.status}.`);
    }
    const code = json['code'];
    if (code === 'Ok' && res.ok) return json;
    const detail = typeof json['message'] === 'string' ? ` ${json['message']}` : '';
    if (code === 'NoRoute' || code === 'NoSegment' || code === 'NoMatch') return fail('SIN_RUTA', `OSRM no encontró un camino.${detail}`);
    if (code === 'TooBig') return fail('TRAZA_EXTENSA', `El pedido supera el límite del servidor OSRM.${detail}`);
    return fail('RECHAZADO', `OSRM rechazó el pedido (${code}).${detail}`);
  }
}

function invalidResponse(): RoutingFailure {
  return fail('RESPUESTA_INVALIDA', 'La respuesta de OSRM no tiene el formato documentado.');
}

function isFailure(v: Record<string, unknown> | RoutingFailure): v is RoutingFailure {
  return isRecord(v['error' as keyof typeof v]);
}
