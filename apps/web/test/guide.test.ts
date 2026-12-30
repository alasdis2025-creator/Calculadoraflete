import { describe, expect, it } from 'vitest';
import { ahead, measured, progress } from '../src/lib/guide.ts';

// 1 km hacia el este y 1 km de vuelta por la misma calle.
const K = 0.00994, r = measured({ distanceM: 2000, durationS: 200, line: [[-57.6, -25.3], [-57.6 + K, -25.3], [-57.6, -25.3]] });
describe('trayecto hasta el destino', () => {
  it('sabe por dónde va y cuánto se apartó', () => { const p = progress(r, { lat: -25.3009, lon: -57.6 + K / 2 }); expect(p.m).toBeCloseTo(r.cum[1]! / 2, -1); expect(Math.round(p.off)).toBe(100); });
  it('si la ruta vuelve por el mismo lugar, sigue de donde venía', () => { const at = { lat: -25.3, lon: -57.6 + K / 2 }; expect(progress(r, at, 400).m).toBeLessThan(1000); expect(progress(r, at, 1450).m).toBeGreaterThan(1000); });
  it('lo que falta arranca donde está el camión', () => { const half = ahead(r, r.cum[1]! / 2); expect(half).toHaveLength(3); expect(half[0]![0]).toBeCloseTo(-57.6 + K / 2, 5); expect(ahead(r, 0)).toBe(r.line); expect(ahead(r, 1e9)).toHaveLength(1); });
});
