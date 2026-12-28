import type { TrackGap } from '@alas/core/types';
import { describe, expect, it } from 'vitest';
import {
  TRUCK_ICONS, accuracyFeature, formatDuration, formatTime, placeFeatures, pointAt, prepareTrack, stopFeatures, trackEnds, trackFeatures, truckFeatures,
} from './features.ts';
import { approxMeters } from './geo.ts';
import { truck } from './test-truck.ts';
import type { LiveTruck, TrackPoint } from './types.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 28, 12, 0, s)).toISOString();
const point = (n: number, over: Partial<TrackPoint> = {}): TrackPoint =>
  ({ id: `p${n}`, lat: -25.3, lon: -57 + n / 100, t: at(n * 10), speedMps: 20, accuracyM: 8, verdict: 'OK', cumM: n * 1000, ...over });
const gap = (from: string, to: string, startS: number, endS: number): TrackGap =>
  ({ fromPointId: from, toPointId: to, startedAt: at(startS), endedAt: at(endS), durationS: endS - startS, straightM: 1 });
const parts = (points: TrackPoint[], gaps: TrackGap[], until: number | null = null) =>
  trackFeatures(prepareTrack({ points, gaps }), until).features.map((f) => [f.properties.part, f.geometry.coordinates.map((c) => Math.round((c[0]! + 57) * 100))]);

describe('recorrido', () => {
  it('dibuja una sola línea sin huecos', () => {
    expect(parts([0, 1, 2].map((n) => point(n)), [])).toEqual([['RECORRIDO', [0, 1, 2]]]);
  });

  it('separa el hueco como tramo propio y nunca lo mezcla con el recorrido', () => {
    expect(parts([0, 1, 5, 6].map((n) => point(n)), [gap('p1', 'p5', 10, 50)])).toEqual([
      ['RECORRIDO', [0, 1]], ['HUECO', [1, 5]], ['RECORRIDO', [5, 6]],
    ]);
  });

  it('descarta los puntos no válidos, aunque sean la punta de un hueco', () => {
    const points = [point(0), point(1), point(2, { verdict: 'RUIDO_DETENIDO' }), point(3, { verdict: 'SALTO_IMPOSIBLE' }), point(5), point(6, { verdict: null })];
    expect(parts(points, [gap('p2', 'p5', 20, 50)])).toEqual([['RECORRIDO', [0, 1]], ['HUECO', [1, 5]]]);
  });

  it('ubica por hora un hueco cuyas puntas no vinieron en la lista', () => {
    expect(parts([0, 1, 5, 6].map((n) => point(n)), [gap('x', 'y', 12, 48)])).toEqual([
      ['RECORRIDO', [0, 1]], ['HUECO', [1, 5]], ['RECORRIDO', [5, 6]],
    ]);
  });

  it('soporta huecos seguidos', () => {
    expect(parts([0, 4, 8].map((n) => point(n)), [gap('p4', 'p8', 40, 80), gap('p0', 'p4', 0, 40)])).toEqual([['HUECO', [0, 4]], ['HUECO', [4, 8]]]);
  });

  it('la reproducción avanza hasta el índice pedido y usa el último punto válido', () => {
    const points = [point(0, { verdict: 'IMPRECISO' }), point(1), point(2), point(3, { verdict: 'DUPLICADO' }), point(4)];
    expect(parts(points, [], 3)).toEqual([['RECORRIDO', [1, 2]]]);
    const line = prepareTrack({ points, gaps: [] });
    expect(pointAt(line, 0)).toBeNull();
    expect(pointAt(line, 3)?.id).toBe('p2');
    expect(pointAt(line, 99)?.id).toBe('p4');
  });

  it('recorrido vacío o de un punto', () => {
    expect(parts([], [])).toEqual([]);
    const one = prepareTrack({ points: [point(0)], gaps: [] });
    expect(trackFeatures(one).features).toEqual([]);
    expect(trackEnds(one).features.map((f) => f.properties.label)).toEqual(['Inicio']);
  });
});

describe('camiones', () => {
  const draw = (t: LiveTruck) => truckFeatures([t], () => (t.lat === null ? null : { lat: t.lat, lon: t.lon!, headingDeg: t.headingDeg, facing: null }))[0]?.properties;

  it('no dibuja un camión sin posición', () => {
    expect(draw(truck({ lat: null, lon: null }))).toBeUndefined();
  });

  it('distingue falta de GPS de falta de internet, también cuando faltan las dos', () => {
    expect(draw(truck({ gpsState: 'SIN_SENAL' }))).toMatchObject({ status: 'SIN_SENAL_GPS', sinGps: true, falla: 1 });
    expect(draw(truck({ linkState: 'SIN_CONEXION' }))).toMatchObject({ status: 'SIN_CONEXION', sinGps: false, falla: 1 });
    expect(draw(truck({ linkState: 'SIN_CONEXION', gpsState: 'SIN_SENAL' }))).toMatchObject({ status: 'SIN_CONEXION', sinGps: true });
    expect(draw(truck({ linkState: 'PENDIENTE_SYNC' }))).toMatchObject({ status: 'EN_MOVIMIENTO', falla: 0 });
  });

  it('muestra la flecha solo en movimiento y con rumbo informado', () => {
    expect(draw(truck())).toMatchObject({ icon: TRUCK_ICONS.rumbo, heading: 90 });
    expect(draw(truck({ headingDeg: null }))).toMatchObject({ icon: TRUCK_ICONS.punto, heading: 0 });
    expect(draw(truck({ stopped: true }))).toMatchObject({ icon: TRUCK_ICONS.detenido, heading: 0 });
  });

  it('la precisión desconocida no dibuja círculo', () => {
    expect(accuracyFeature({ lat: -25, lon: -57 }, null)).toEqual([]);
    expect(accuracyFeature({ lat: -25, lon: -57 }, 30)).toHaveLength(1);
  });
});

describe('lugares y paradas', () => {
  it('el radio del lugar mide lo que dice', () => {
    const base = { id: 'l', name: 'Depósito Central', kind: 'DEPOSITO' as const, lat: -25.3, lon: -57.6, radiusM: 200 };
    const [area, center] = placeFeatures([base, { ...base, active: false }]).features;
    expect(center?.geometry.type).toBe('Point');
    const ring = (area!.geometry as { coordinates: number[][][] }).coordinates[0]!;
    expect(ring[0]).toEqual(ring.at(-1));
    for (const [lon, lat] of ring) expect(approxMeters(base, { lat: lat!, lon: lon! })).toBeCloseTo(200, 0);
  });

  it('una parada abierta no inventa su hora de fin', () => {
    const [f] = stopFeatures([{ lat: -25, lon: -57, startedAt: '2026-12-28T15:05:00Z', endedAt: null, durationS: 4000, kind: 'PROLONGADA' }]).features;
    expect(f!.properties).toMatchObject({ label: 'Parada prolongada', to: 'Sigue detenido', duration: '1 h 6 min' });
    // Asunción es UTC-3.
    expect(f!.properties.from).toContain('12:05');
  });

  it('formatos', () => {
    expect([30, 180, 3600, 5400, NaN].map(formatDuration)).toEqual(['menos de 1 min', '3 min', '1 h', '1 h 30 min', '—']);
    expect(formatTime('roto')).toBe('—');
  });
});
