import { describe, expect, it } from 'vitest';
import { latFromMercatorY, mercatorY } from './geo.ts';
import { pickAt, viewBox } from './MiniMap.tsx';
import { PARAGUAY_RING } from './paraguay.ts';

describe('minimapa', () => {
  it('el contorno es un anillo cerrado con los extremos de Paraguay', () => {
    expect(PARAGUAY_RING[0]).toEqual(PARAGUAY_RING.at(-1));
    const lons = PARAGUAY_RING.map((p) => p[0]);
    const lats = PARAGUAY_RING.map((p) => p[1]);
    expect([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].map((v) => Math.round(v * 10) / 10)).toEqual([-62.6, -27.6, -54.2, -19.3]);
  });

  it('Mercator ida y vuelta', () => {
    expect(latFromMercatorY(mercatorY(-25.3))).toBeCloseTo(-25.3, 9);
  });

  it('el clic cae donde se ve, también con márgenes a los costados', () => {
    const box = viewBox([-57.7, -25.4, -57.5, -25.2]);
    // Lado del dibujo en un lienzo más ancho que alto: sobra lugar a izquierda y derecha.
    const size = { width: 400, height: 200 };
    const center = pickAt(200, 100, size);
    expect(center.lon).toBeCloseTo((-62.65 - 54.245) / 2, 1);
    expect(box.width).toBeGreaterThanOrEqual(6);
  });

  it('una vista más grande que el país se recorta al dibujo', () => {
    const { x, y, width, height } = viewBox([-80, -40, -30, 0]);
    expect(x).toBe(1);
    expect(y).toBe(1);
    expect(width).toBeGreaterThan(80);
    expect(height).toBeGreaterThan(80);
  });
});
