import { checkPoints, DEFAULT_MAX_SNAP_M, fail, isAmount, isRecord, requestJson } from './http.ts';
import { decodePolyline } from './polyline.ts';
import type { HttpOptions, LatLon, MatchResult, RouteResult, RoutingFailure, RoutingProvider, TracePoint } from './types.ts';

/** Medidas del camión para no rutear por donde no pasa. Sin informar, Valhalla usa sus valores (4,11 m de alto, 21,77 t). */
export interface TruckProfile { heightM?: number; widthM?: number; lengthM?: number; weightT?: number; axleLoadT?: number; axleCount?: number; hazmat?: boolean; }
export interface ValhallaOptions extends HttpOptions { truck?: TruckProfile; }

interface Trip { distanceM: number; durationS: number; line: [number, number][]; }

function readTrip(v: unknown): Trip | null {
  if (!isRecord(v) || v['status'] !== 0 || v['units'] !== 'kilometers') return null;
  const { summary, legs } = v;
  if (!isRecord(summary) || !isAmount(summary['length']) || !isAmount(summary['time']) || !Array.isArray(legs) || legs.length === 0) return null;
  const line: [number, number][] = [];
  for (const leg of legs as unknown[]) {
    if (!isRecord(leg) || typeof leg['shape'] !== 'string') return null;
    const part = decodePolyline(leg['shape']);
    if (!part) return null;
    // Cada etapa empieza donde terminó la anterior.
    const last = line.at(-1);
    const first = part[0];
    line.push(...(last && first && last[0] === first[0] && last[1] === first[1] ? part.slice(1) : part));
  }
  return line.length < 2 ? null : { distanceM: summary['length'] * 1000, durationS: summary['time'], line };
}

/** Códigos internos de Valhalla para "no hay camino" (170, 442 a 444) y "punto o traza lejos de la red vial" (171, 172). */
const NO_ROUTE = new Set([170, 171, 172, 442, 443, 444]);

export class ValhallaProvider implements RoutingProvider {
  readonly name = 'VALHALLA';
  readonly #opts: ValhallaOptions;

  constructor(opts: ValhallaOptions) { this.#opts = opts; }

  async route(points: LatLon[]): Promise<RouteResult | RoutingFailure> {
    const invalid = checkPoints(points);
    if (invalid) return invalid;
    const trips = await this.#request('/route', {
      ...this.#common(),
      locations: points.map((p) => ({ lat: p.lat, lon: p.lon, type: 'break', search_cutoff: this.#opts.maxSnapM ?? DEFAULT_MAX_SNAP_M })),
    });
    if ('error' in trips) return trips;
    const trip = trips[0]!;
    return { distanceM: trip.distanceM, durationS: trip.durationS, geometry: { type: 'LineString', coordinates: trip.line }, source: 'VALHALLA' };
  }

  async matchTrace(points: TracePoint[]): Promise<MatchResult | RoutingFailure> {
    const invalid = checkPoints(points);
    if (invalid) return invalid;
    const timed = points.every((p) => p.timeS !== undefined);
    const accuracies = points.flatMap((p) => (p.accuracyM == null ? [] : [p.accuracyM])).sort((a, b) => a - b);
    const median = accuracies[Math.floor(accuracies.length / 2)];
    const trips = await this.#request('/trace_route', {
      ...this.#common(),
      shape: points.map((p) => ({ lat: p.lat, lon: p.lon, ...(timed ? { time: p.timeS } : {}) })),
      shape_match: 'map_snap',
      use_timestamps: timed,
      ...(median === undefined ? {} : { trace_options: { gps_accuracy: Math.min(100, Math.max(1, median)) } }),
    });
    if ('error' in trips) return trips;
    // Ante una discontinuidad Valhalla corta la traza y manda el resto como "alternates": son tramos, no opciones.
    return {
      distanceM: trips.reduce((s, t) => s + t.distanceM, 0),
      durationS: trips.reduce((s, t) => s + t.durationS, 0),
      geometry: trips.length === 1
        ? { type: 'LineString', coordinates: trips[0]!.line }
        : { type: 'MultiLineString', coordinates: trips.map((t) => t.line) },
      source: 'VALHALLA',
      complete: trips.length === 1,
    };
  }

  #common(): Record<string, unknown> {
    const t = this.#opts.truck ?? {};
    const truck = {
      height: t.heightM, width: t.widthM, length: t.lengthM, weight: t.weightT, axle_load: t.axleLoadT, axle_count: t.axleCount, hazmat: t.hazmat,
    };
    return { costing: 'truck', costing_options: { truck }, units: 'kilometers', directions_type: 'none' };
  }

  async #request(path: string, body: unknown): Promise<[Trip, ...Trip[]] | RoutingFailure> {
    const res = await requestJson(this.#opts, path, body);
    if ('error' in res) return res;
    const json = res.json;
    if (!res.ok) {
      const code = isRecord(json) ? json['error_code'] : undefined;
      const detail = isRecord(json) && typeof json['error'] === 'string' ? ` ${json['error']}` : '';
      // 153 y 154: más puntos o más kilómetros que los límites de `service_limits` del servidor.
      if (code === 153 || code === 154) return fail('TRAZA_EXTENSA', `El pedido supera el límite del servidor Valhalla.${detail}`);
      return typeof code === 'number' && NO_ROUTE.has(code)
        ? fail('SIN_RUTA', `Valhalla no encontró un camino para camión.${detail}`)
        : fail('RECHAZADO', `Valhalla respondió HTTP ${res.status}.${detail}`);
    }
    if (!isRecord(json)) return fail('RESPUESTA_INVALIDA', 'La respuesta de Valhalla no tiene el formato documentado.');
    const alternates = Array.isArray(json['alternates']) ? (json['alternates'] as unknown[]) : [];
    const trips = [json['trip'], ...alternates.map((a) => (isRecord(a) ? a['trip'] : null))].map(readTrip);
    if (trips.some((t) => t === null)) return fail('RESPUESTA_INVALIDA', 'La respuesta de Valhalla no tiene el formato documentado.');
    return trips as [Trip, ...Trip[]];
  }
}
