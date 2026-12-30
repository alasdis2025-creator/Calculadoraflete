import type { PlaceKind, StopKind } from '@alas/core/types';
import type { Feature, FeatureCollection, LineString, Point, Polygon } from 'geojson';
import { circleRing, isValidPosition } from './geo.ts';
import type { LatLon } from './geo.ts';
import type { TruckGroup } from './truck-groups.ts';
import type { TruckPosition } from './truck-motion.ts';
import { bearing, metersBetween, splitLine } from './truck-path.ts';
import type { Pt } from './truck-path.ts';
import { TRUCK_STATUS, truckStatus } from './truck-status.ts';
import { nameOf } from '../lib/fleet.ts';
import type { LiveTruck, Place, Stop, Track, TrackPoint, TruckStatus } from './types.ts';

// ───────── Camiones ─────────

export interface TruckProps { id: string; /** Lo que se lee al lado del camión. */ name: string; status: TruckStatus; color: string; icon: string; /** Marca sobre el modelo 3D. Vacía si anda normal. */ badge: string; heading: number; sinGps: boolean; falla: 0 | 1; }
export interface GroupProps { /** Posición en la lista de grupos. */ grupo: number; cantidad: number; fallas: number; }

export const TRUCK_ICONS = {
  rumbo: 'alas-rumbo', punto: 'alas-punto', detenido: 'alas-detenido', sinGps: 'alas-sin-gps', sinConexion: 'alas-sin-conexion',
} as const;
export const TRUCK_BADGES = { detenido: 'alas-marca-detenido', sinGps: 'alas-marca-sin-gps', sinConexion: 'alas-marca-sin-conexion', sinNada: 'alas-marca-sin-nada' } as const;

function truckBadge(status: TruckStatus, sinGps: boolean): string {
  if (status === 'SIN_CONEXION') return sinGps ? TRUCK_BADGES.sinNada : TRUCK_BADGES.sinConexion;
  return sinGps ? TRUCK_BADGES.sinGps : status === 'DETENIDO' ? TRUCK_BADGES.detenido : '';
}

function truckIcon(status: TruckStatus, heading: number | null): string {
  switch (status) {
    case 'SIN_CONEXION': return TRUCK_ICONS.sinConexion;
    case 'SIN_SENAL_GPS': return TRUCK_ICONS.sinGps;
    case 'DETENIDO': return TRUCK_ICONS.detenido;
    // Sin rumbo informado no se dibuja una flecha: apuntaría a un lugar inventado.
    case 'EN_MOVIMIENTO': return heading === null ? TRUCK_ICONS.punto : TRUCK_ICONS.rumbo;
  }
}

/** Los camiones sin posición válida no se dibujan; la pantalla los lista aparte. */
export function truckFeatures(
  trucks: readonly LiveTruck[], positionOf: (truckId: string) => TruckPosition | null,
): Feature<Point, TruckProps>[] {
  return trucks.flatMap((t) => {
    const p = positionOf(t.truckId);
    if (!p) return [];
    const status = truckStatus(t);
    const icon = truckIcon(status, p.headingDeg);
    const sinGps = t.gpsState === 'SIN_SENAL' || t.gpsState === 'DESCONOCIDO';
    return [{
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
      properties: {
        id: t.truckId, name: nameOf(t), status, color: TRUCK_STATUS[status].color, icon, badge: truckBadge(status, sinGps),
        heading: icon === TRUCK_ICONS.rumbo ? Math.round(p.headingDeg!) : 0,
        sinGps, falla: sinGps || status === 'SIN_CONEXION' ? 1 as const : 0 as const,
      },
    }];
  });
}

export function groupFeatures(groups: readonly TruckGroup[], failing: (id: string) => boolean): Feature<Point, GroupProps>[] {
  return groups.map((g, grupo) => pointFeature(g, { grupo, cantidad: g.ids.length, fallas: g.ids.filter(failing).length }));
}

/** Recorrido que cada camión lleva detrás. Un hueco de señal corta la línea: no se une. */
export function trailFeatures(lines: readonly { id: string; older: Pt[][]; fixed: Pt[] }[], colorOf: (id: string) => string): FeatureCollection<LineString, { id: string; actual: boolean; color: string }> {
  const line = (id: string, coordinates: Pt[], actual: boolean) => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates }, properties: { id, actual, color: colorOf(id) } });
  // Dos camiones por la misma ruta: el recorrido más largo va debajo y el más corto se sigue viendo.
  const length = ({ fixed }: { fixed: Pt[] }) => fixed.reduce((m, p, i) => (i ? m + metersBetween(fixed[i - 1]!, p) : 0), 0);
  const sorted = lines.map((l) => ({ l, m: length(l) })).sort((a, b) => b.m - a.m).map(({ l }) => l);
  return collection(sorted.flatMap(({ id, older, fixed }) => [...older.map((l) => line(id, l, false)), ...(fixed.length > 1 ? [line(id, fixed, true)] : [])]));
}

/** Círculo de precisión del GPS del camión elegido. */
export function accuracyFeature(p: LatLon, accuracyM: number | null): Feature<Polygon, null>[] {
  if (accuracyM === null || !(accuracyM > 0)) return [];
  return [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(p.lat, p.lon, accuracyM)] }, properties: null }];
}

// ───────── Lugares ─────────

export const PLACE_LABEL: Record<PlaceKind, string> = {
  CENTRAL: 'Casa central', DEPOSITO: 'Depósito', SUCURSAL: 'Sucursal', CLIENTE: 'Cliente', CARGA: 'Carga', DESCARGA: 'Descarga', POI: 'Punto de interés',
};

interface PlaceProps { id: string; name: string; kindLabel: string; home: boolean; }

export function placeFeatures(places: readonly Place[]): FeatureCollection<Polygon | Point, PlaceProps> {
  return collection(places.filter((p) => p.active !== false && isValidPosition(p.lat, p.lon)).flatMap((p): Feature<Polygon | Point, PlaceProps>[] => {
    const properties = { id: p.id, name: p.name, kindLabel: PLACE_LABEL[p.kind], home: p.kind === 'CENTRAL' };
    return [
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(p.lat, p.lon, p.radiusM)] }, properties },
      pointFeature(p, properties),
    ];
  }));
}

// ───────── Paradas ─────────

export const STOP_KIND: Record<StopKind, { label: string; color: string }> = {
  NORMAL: { label: 'Parada', color: '#0ea5e9' },
  PROLONGADA: { label: 'Parada prolongada', color: '#d97706' },
  EN_DEPOSITO: { label: 'En depósito', color: '#0f766e' },
  EN_DESTINO: { label: 'En destino', color: '#15803d' },
  // Es un aviso para revisar, no una irregularidad comprobada.
  POSIBLE_INCIDENCIA: { label: 'Parada para revisar', color: '#c026d3' },
};

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return 'menos de 1 min';
  const min = Math.floor(seconds / 60);
  return min < 60 ? `${min} min` : min % 60 === 0 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

const TIME = new Intl.DateTimeFormat('es-PY', {
  timeZone: 'America/Asuncion', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : TIME.format(d);
}

export interface StopProps { index: number; label: string; color: string; duration: string; from: string; to: string; }

export function stopFeatures(stops: readonly Stop[]): FeatureCollection<Point, StopProps> {
  return collection(stops.flatMap((s, index) => (isValidPosition(s.lat, s.lon) ? [{
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
    properties: {
      index, ...STOP_KIND[s.kind], duration: formatDuration(s.durationS), from: formatTime(s.startedAt),
      to: s.endedAt === null ? 'Sigue detenido' : formatTime(s.endedAt),
    },
  }] : [])));
}

// ───────── Recorrido ─────────

export type TrackPart = 'RECORRIDO' | 'HUECO';
type PartFeature = Feature<LineString, { part: TrackPart }>;

export interface TrackLine {
  /** Puntos válidos, con su índice en `track.points`. */
  valid: { index: number; point: TrackPoint }[];
  /** `cut[i]`: entre el válido i-1 y el i hubo un hueco de señal. */
  cut: boolean[];
}

/** Un punto con calle conocida se dibuja sobre ella. */
const onRoad = (p: TrackPoint): TrackPoint => { const end = p.via?.at(-1); return end ? { ...p, lon: end[0], lat: end[1] } : p; };

/** Ubica cada hueco entre los puntos válidos. Un hueco puede empezar o terminar en un punto que no se dibuja. */
export function prepareTrack(track: Track): TrackLine {
  const { points } = track;
  const byId = new Map(points.map((p, i) => [p.id, i]));
  const firstAt = (match: (t: number) => boolean) => {
    const i = points.findIndex((p) => match(Date.parse(p.t)));
    return i < 0 ? points.length : i;
  };
  // Si la API no manda alguna de las puntas, el hueco se ubica por hora: perderlo lo dibujaría como recorrido.
  const gaps = track.gaps.map((g) => ({
    from: byId.get(g.fromPointId) ?? firstAt((t) => t > Date.parse(g.startedAt)) - 1,
    to: byId.get(g.toPointId) ?? firstAt((t) => t >= Date.parse(g.endedAt)),
  })).sort((a, b) => a.from - b.from);
  const valid = points.flatMap((point, index) => (point.verdict === 'OK' && isValidPosition(point.lat, point.lon) ? [{ index, point: onRoad(point) }] : []));
  let g = 0;
  const cut = valid.map(({ index }, i) => {
    if (i === 0) return false;
    const prev = valid[i - 1]!.index;
    while (g < gaps.length && gaps[g]!.to <= prev) g++;
    return g < gaps.length && gaps[g]!.from < index;
  });
  return { valid, cut };
}

/**
 * Tramos hasta el índice `until` de `track.points` (null = todo). Los huecos salen como tramos aparte de dos
 * puntos: unen dónde se perdió y dónde volvió la señal, y se dibujan distinto porque no son recorrido medido.
 * `truck`: dónde está dibujado el camión; la línea no se le adelanta.
 */
export function trackFeatures(line: TrackLine, until: number | null = null, truck: Pt | null = null): FeatureCollection<LineString, { part: TrackPart }> {
  const out: PartFeature[] = [];
  let run: [number, number][] = [];
  const flush = () => { if (run.length > 1) out.push(lineFeature('RECORRIDO', run)); };
  for (const [i, { index, point }] of line.valid.entries()) {
    if (until !== null && index > until) break;
    const c: [number, number] = [point.lon, point.lat];
    if (line.cut[i]) {
      flush();
      out.push(lineFeature('HUECO', [run.at(-1)!, c]));
      run = [c];
    } else if (run.length && point.via) run.push(...point.via);
    else run.push(c);
  }
  if (truck) run = splitLine(run, truck)?.done ?? run;
  flush();
  return collection(out);
}

/** Último punto válido en o antes del índice pedido; null si todavía no hubo ninguno. */
export function pointAt(line: TrackLine, index: number): TrackPoint | null {
  let lo = 0;
  let hi = line.valid.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (line.valid[mid]!.index <= index) lo = mid + 1; else hi = mid;
  }
  return line.valid[lo - 1]?.point ?? null;
}

/** Dirección en la que venía al pasar por ese punto. null si todavía no se movió. */
export function courseAt(line: TrackLine, index: number): number | null {
  const i = line.valid.findLastIndex((v) => v.index <= index);
  const at = line.valid[i];
  if (!at) return null;
  const p: Pt = [at.point.lon, at.point.lat];
  for (let j = i; j >= 0; j--) {
    const { point } = line.valid[j]!;
    for (const q of [...(point.via ?? [[point.lon, point.lat] as Pt])].reverse()) if (metersBetween(q, p) > 15) return bearing(q, p);
  }
  return null;
}

/** Tramos medidos, sin los huecos. */
export const trackLines = (line: TrackLine): Pt[][] => trackFeatures(line).features.filter((f) => f.properties.part === 'RECORRIDO').map((f) => f.geometry.coordinates as Pt[]);

/** Primer y último punto registrados. No se llama "llegada" al último: el viaje puede seguir. Con el camión a la vista, el último sobra. */
export function trackEnds(line: TrackLine, live = false): FeatureCollection<Point, { label: string }> {
  const first = line.valid[0]?.point;
  const last = line.valid.at(-1)?.point;
  return collection([
    ...(first ? [pointFeature(first, { label: 'Inicio' })] : []),
    ...(last && last !== first && !live ? [pointFeature(last, { label: 'Último punto' })] : []),
  ]);
}

export function pointFeature<P extends object | null>(p: LatLon, properties: P): Feature<Point, P> {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties };
}

function lineFeature(part: TrackPart, coordinates: [number, number][]): PartFeature {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { part } };
}

export function collection<G extends Point | Polygon | LineString, P extends object | null>(
  features: Feature<G, P>[],
): FeatureCollection<G, P> {
  return { type: 'FeatureCollection', features };
}
