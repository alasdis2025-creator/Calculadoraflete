import { expect, it } from 'vitest';
import { ends, hub, inside, middle, nextSpot, outline, spots, type P } from './paraguay-map.ts';

it('ALAS queda en Luque, y los destinos dentro del país', () => {
  for (const p of outline) expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThanOrEqual(0.5 + 1e-9);
  expect(inside(middle)).toBe(true); expect(Math.hypot(middle.x, middle.y)).toBeLessThan(0.1);
  // Luque: abajo y apenas a la derecha del centro, contra el río.
  expect(inside(hub)).toBe(true); expect(inside({ x: hub.x - 0.06, y: hub.y })).toBe(false); expect(hub.y).toBeGreaterThan(0.1);
  expect(ends.every(inside)).toBe(true); expect(inside({ x: -0.48, y: 0.48 })).toBe(false);
  for (const p of ends) expect(Math.hypot(p.x - hub.x, p.y - hub.y)).toBeGreaterThan(0.12);
});

it('un punto no repite lugar ni se encima con los que están a la vista', () => {
  expect(spots.length).toBeGreaterThan(25); expect(spots.every(inside)).toBe(true);
  const recent: P[] = []; let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 300; n++) {
    const busy = recent.slice(-4), p = nextSpot(busy, recent, random);
    expect(recent).not.toContain(p); for (const b of busy) expect(Math.hypot(p.x - b.x, p.y - b.y)).toBeGreaterThan(0.05);
    recent.push(p); if (recent.length > 14) recent.shift();
  }
});
