import { describe, expect, it } from 'vitest';
import { MAX_TAGS, MAX_TRUCKS_WITH_TAGS, STEM_PX, TAG_SIZE, fitPadding, layoutTags } from './tag-layout.ts';
import type { TagCandidate, TagPlacement } from './tag-layout.ts';
import { destinationText, formatKm, tagLabel } from './tags.ts';
import { truck } from './test-truck.ts';
import { statusText, truckChips } from './truck-status.ts';

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const screen = { width: 1600, height: 900, padding: NONE, zoom: 8, compact: false, shown: new Map<string, TagPlacement>() };
const c = (id: string, x: number, y: number, must = false): TagCandidate => ({ id, x, y, must });
const rects = (candidates: TagCandidate[], out: ReturnType<typeof layoutTags>) => out.map((p) => {
  const at = candidates.find((k) => k.id === p.id)!;
  const { width, height } = TAG_SIZE.normal;
  const x0 = at.x + p.dx - width / 2;
  const y0 = p.below ? at.y + STEM_PX : at.y - STEM_PX - height;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
});

describe('reparto de fichas', () => {
  it('nunca más de seis, sin taparse y dentro de la pantalla', () => {
    const all = Array.from({ length: MAX_TRUCKS_WITH_TAGS }, (_, i) => c(`t${i}`, 40 + (i % 4) * 400, 150 + Math.floor(i / 4) * 300));
    const out = layoutTags(all, screen);
    expect(out).toHaveLength(MAX_TAGS);
    const r = rects(all, out);
    for (const [i, a] of r.entries()) {
      expect(a.x0 >= 0 && a.y0 >= 0 && a.x1 <= 1600 && a.y1 <= 900).toBe(true);
      for (const b of r.slice(i + 1)) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
    }
  });

  it('las que no entran quedan como punto; el elegido entra primero', () => {
    const close = [c('a', 800, 400), c('b', 805, 402), c('c', 810, 404, true)];
    expect(layoutTags(close, screen)[0]!.id).toBe('c');
    expect(layoutTags(close, screen).length).toBeLessThan(3);
  });

  it('se corre a un costado antes que quedar sin ficha, y después no salta', () => {
    const pair = [c('a', 800, 400), c('b', 960, 400)];
    const out = layoutTags(pair, screen);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
    expect(out[1]!.shift).toBe(1);
    const alone = layoutTags([pair[1]!], { ...screen, shown: new Map(out.map((p) => [p.id, p])) });
    expect(alone[0]!.shift).toBe(1);
  });

  it('señalar un camión no desaloja fichas si hay otro lugar', () => {
    const a = c('a', 800, 400);
    const shown = new Map(layoutTags([a], screen).map((p) => [p.id, p]));
    const out = layoutTags([a, c('b', 830, 500, true)], { ...screen, shown });
    expect(out.map((p) => p.id).sort()).toEqual(['a', 'b']);
  });

  it('las que ya estaban a la vista tienen prioridad, para no parpadear', () => {
    const close = [c('a', 800, 200), c('b', 805, 202)];
    expect(layoutTags(close, { ...screen, height: 260 }).map((p) => p.id)).toEqual(['a']);
    expect(layoutTags(close, { ...screen, height: 260, shown: new Map([['b', { id: 'b', below: true, shift: 0, dx: 0 }]]) }).map((p) => p.id)).toEqual(['b']);
  });

  it('con muchos camiones o de lejos, solo el elegido y el señalado', () => {
    const many = Array.from({ length: MAX_TRUCKS_WITH_TAGS + 1 }, (_, i) => c(`t${i}`, 100 + i * 110, 500, i === 3));
    expect(layoutTags(many, screen).map((p) => p.id)).toEqual(['t3']);
    expect(layoutTags([c('a', 800, 400), c('b', 300, 400, true)], { ...screen, zoom: 3 }).map((p) => p.id)).toEqual(['b']);
  });

  it('no pone fichas detrás de los paneles', () => {
    const panel = { ...screen, padding: { ...NONE, right: 420 } };
    expect(layoutTags([c('a', 1300, 400, true)], panel)).toEqual([]);
    const [p] = layoutTags([c('a', 1150, 400)], panel);
    expect(1150 + p!.dx + TAG_SIZE.normal.width / 2).toBeLessThanOrEqual(1180);
  });

  it('no tapa el punto de otro camión, aunque ese no tenga viaje', () => {
    expect(layoutTags([c('a', 800, 400), { ...c('b', 830, 300), idle: true }], screen)).toEqual([{ id: 'a', below: false, shift: -1, dx: 20 - TAG_SIZE.normal.width / 2 }]);
    const around = [[800, 300], [800, 500]].map(([x, y], i) => ({ ...c(`o${i}`, x!, y!), idle: true }));
    expect(layoutTags([c('a', 800, 400), ...around], screen)).toEqual([]);
  });

  it('cerca del borde de arriba va debajo del camión', () => {
    expect(layoutTags([c('a', 800, 60)], screen)).toEqual([{ id: 'a', below: true, shift: 0, dx: 0 }]);
  });

  it('con `up` va siempre arriba, y abajo solo si arriba no entra', () => {
    const spot = (y: number) => layoutTags([c('a', 800, y, true), c('b', 800, y - 60)], { ...screen, up: true }).find((p) => p.id === 'a')!.below;
    expect([spot(400), spot(60)]).toEqual([false, true]);
  });

  it('el relleno siempre deja mapa a la vista', () => {
    const p = fitPadding({ top: 80, right: 420, bottom: 80, left: 0 }, 380, 700);
    expect(p.right).toBeCloseTo(220);
    expect(p.top).toBe(80);
    expect(fitPadding({ top: 10, right: 20, bottom: 30, left: 40 }, 1600, 900)).toEqual({ top: 10, right: 20, bottom: 30, left: 40 });
  });
});

describe('contenido de la ficha', () => {
  it('km', () => {
    expect([0, 3450, 327_456, 1_234_567].map(formatKm)).toEqual(['0', '3,5', '327', '1.235']);
    expect(formatKm(NaN)).toBe('—');
  });

  it('GPS e internet son chips distintos', () => {
    expect(truckChips(truck()).map((x) => x.label)).toEqual(['En movimiento']);
    // En viaje y ningún teléfono se conectó desde la salida: no es un corte de internet.
    const waiting = truck({ linkState: 'SIN_CONEXION', gpsState: 'DESCONOCIDO', tripId: 'v', startedAt: '2026-12-28T12:00:00Z', lastContact: null });
    expect([truckChips(waiting).map((x) => x.label), statusText(waiting, 0)]).toEqual([['Falta conectar GPS'], 'Falta conectar GPS']);
    expect(statusText({ ...waiting, lastContact: '2026-12-28T12:30:00Z' }, 0)).toBe('Sin internet');
    expect(truckChips(truck({ stopped: true })).map((x) => x.label)).toEqual(['Detenido']);
    expect(truckChips(truck({ stopped: true, stoppedAt: '2026-12-28T12:00:00Z' }), Date.parse('2026-12-28T13:05:00Z'))[0]!.label).toBe('Detenido 1 h 05 min');
    expect(truckChips(truck({ linkState: 'SIN_CONEXION', gpsState: 'SIN_SENAL' })).map((x) => x.label)).toEqual(['Sin internet', 'Sin GPS']);
  });

  it('dice lo que no sabe en vez de inventarlo', () => {
    expect(destinationText({ tripId: null, destinationName: null })).toBe('Sin viaje');
    expect(destinationText({ tripId: 'v', destinationName: null })).toBe('Sin destino');
    expect(tagLabel(truck({ tripId: 'v', destinationName: 'Encarnación', distanceM: 120_000 })))
      .toBe('Camión ABC 123, en movimiento, 120 km recorridos. A Encarnación.');
  });
});
