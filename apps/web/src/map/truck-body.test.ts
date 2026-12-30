import { describe, expect, it } from 'vitest';
import { moveBody, newBody } from './truck-body.ts';
import type { Body } from './truck-body.ts';

/** Anda `seconds` con la velocidad y el rumbo que digan las funciones del tiempo. */
function drive(b: Body, seconds: number, speed: (t: number) => number, facing: (t: number) => number, ms = 1000 / 60): { low: number; high: number; busy: boolean } {
  let low = 0, high = 0, busy = true;
  for (let t = 0; t < seconds; t += ms / 1000) { busy = moveBody(b, facing(t), (speed(t) * ms) / 1000, ms); low = Math.min(low, b.pitch); high = Math.max(high, b.pitch); }
  return { low, high, busy };
}

describe('carrocería', () => {
  it('al frenar baja la trompa, rebota y queda quieta', () => {
    const b = newBody(90);
    drive(b, 4, () => 15, () => 90);
    const { low, high, busy } = drive(b, 8, (t) => Math.max(0, 15 - 5 * t), () => 90);
    expect(low).toBeLessThan(-0.03);
    expect(high).toBeGreaterThan(0.005);
    expect(busy).toBe(false);
    expect([b.speed, b.pitch, b.roll, b.heave]).toEqual([0, 0, 0, 0]);
  });

  it('en una curva a la derecha dobla las ruedas a la derecha y se inclina a la izquierda, sin exagerar', () => {
    const b = newBody(0);
    drive(b, 3, () => 9, (t) => 25 * t);
    expect(b.steer).toBeGreaterThan(0.1);
    expect(b.roll).toBeLessThan(-0.02);
    drive(b, 3, () => 30, (t) => (75 + 200 * t) % 360);
    expect(Math.abs(b.steer)).toBeLessThan(0.33);
    expect(Math.abs(b.roll)).toBeLessThan(0.11);
  });

  it('un quiebre de rumbo lo alcanza de a poco, por el lado corto y sin pasarse', () => {
    const b = newBody(350);
    let last = -10;
    for (let i = 0; i < 60; i++) {
      moveBody(b, 20, 0.2, 1000 / 60);
      const h = b.heading! > 180 ? b.heading! - 360 : b.heading!;
      expect(h).toBeGreaterThanOrEqual(last - 1e-9);
      expect(h).toBeLessThan(20.2);
      last = h;
    }
    expect(last).toBeCloseTo(20, 0);
  });

  it('con pocos cuadros por segundo no se descontrola, y un salto de posición no la sacude', () => {
    const b = newBody(90);
    drive(b, 20, (t) => (t % 4 < 2 ? 18 : 0), (t) => (t * 40) % 360, 180);
    expect(Math.abs(b.pitch) + Math.abs(b.roll)).toBeLessThan(0.25);
    const c = newBody(90);
    drive(c, 1, () => 5000, () => 90);
    expect(c.speed).toBe(0);
    expect(c.pitch).toBeCloseTo(0, 6);
  });
});
