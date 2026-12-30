import { expect, it } from 'vitest';
import { guideColor } from '../src/map/overlay.ts';
it('el trazo del trayecto siempre avanza: ningún punto repetido ni al revés', () => {
  for (let k = 0; k <= 1; k += 0.001) { const e = guideColor(k, false) as unknown[], stops = e.slice(3).filter((_, i) => i % 2 === 0) as number[]; expect(stops.every((s, i) => i === 0 || s > stops[i - 1]!)).toBe(true); }
});
