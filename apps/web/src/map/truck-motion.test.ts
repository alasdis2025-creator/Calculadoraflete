import { describe, expect, it } from 'vitest';
import { truck } from './test-truck.ts';
import { TruckMotion, lerpHeading } from './truck-motion.ts';

const T0 = Date.UTC(2026, 11, 28, 12);
const gps = (s: number) => new Date(T0 + s * 1000).toISOString();
const yes = { animate: () => true };
const A = { lat: -25.3, lon: -57.6 };
const B = { lat: -25.3, lon: -57.599 };

describe('movimiento', () => {
  it('va de la posición anterior a la nueva y se queda ahí, sin adelantarse', () => {
    const m = new TruckMotion();
    m.receive([truck({ ...A, gpsTime: gps(0) })], 0, yes);
    expect(m.isMoving(0)).toBe(false);
    m.receive([truck({ ...B, gpsTime: gps(10) })], 1000, yes);
    expect(m.position('t1', 1000)).toMatchObject(A);
    expect(m.position('t1', 7000)!.lon).toBeCloseTo(-57.5995, 6);
    for (const now of [13_000, 20_000, 9e9]) expect(m.position('t1', now)).toMatchObject(B);
    // Sigue en marcha un poco después de los 10 s: el próximo dato lo encuentra andando.
    expect(m.isMoving(11_500)).toBe(true);
    expect(m.isMoving(13_000)).toBe(false);
  });

  it('todas las posiciones intermedias quedan entre las dos recibidas', () => {
    const m = new TruckMotion();
    m.receive([truck({ ...A, gpsTime: gps(0) })], 0, yes);
    m.receive([truck({ ...B, gpsTime: gps(5) })], 100, yes);
    for (let now = 0; now < 4000; now += 37) {
      const { lon } = m.position('t1', now)!;
      expect(lon).toBeGreaterThanOrEqual(A.lon);
      expect(lon).toBeLessThanOrEqual(B.lon);
    }
  });

  it('una posición nueva a mitad de camino sigue desde lo dibujado, sin saltos', () => {
    const m = new TruckMotion();
    m.receive([truck({ ...A, gpsTime: gps(0) })], 0, yes);
    m.receive([truck({ ...B, gpsTime: gps(10) })], 0, yes);
    const before = m.position('t1', 1000)!.lon;
    m.receive([truck({ ...B, lon: -57.598, gpsTime: gps(11) })], 1000, yes);
    expect(m.position('t1', 1000)!.lon).toBeCloseTo(before, 9);
  });

  it('no anima un hueco largo, un salto grande, un dato atrasado ni lo que no se vería', () => {
    const cases = [
      { to: B, t: 600, opts: yes },
      { to: { lat: -25.4, lon: -57.6 }, t: 10, opts: yes },
      { to: B, t: -5, opts: yes },
      { to: B, t: 10, opts: { animate: () => false } },
    ];
    for (const { to, t, opts } of cases) {
      const m = new TruckMotion();
      m.receive([truck({ ...A, gpsTime: gps(0) })], 0, yes);
      m.receive([truck({ ...to, gpsTime: gps(t) })], 0, opts);
      expect(m.position('t1', 0)).toMatchObject(to);
      expect(m.isMoving(0)).toBe(false);
    }
  });

  it('repetir el mismo dato no reinicia el movimiento, y settle lo termina', () => {
    const m = new TruckMotion();
    m.receive([truck({ ...A, gpsTime: gps(0) })], 0, yes);
    m.receive([truck({ ...B, gpsTime: gps(10) })], 0, yes);
    m.receive([truck({ ...B, gpsTime: gps(10) })], 9000, yes);
    expect(m.isMoving(12_100)).toBe(false);
    m.settle();
    expect(m.position('t1', 0)).toMatchObject(B);
  });

  it('ignora coordenadas inválidas y olvida los camiones que ya no están', () => {
    const m = new TruckMotion();
    m.receive([truck({ lat: NaN }), truck({ truckId: 't2', lat: null })], 0, yes);
    expect(m.position('t1', 0)).toBeNull();
    m.receive([truck()], 0, yes);
    m.receive([], 0, yes);
    expect(m.position('t1', 0)).toBeNull();
  });

  it('gira por el lado corto', () => {
    expect(lerpHeading(350, 10, 0.5)).toBeCloseTo(0);
    expect(lerpHeading(10, 350, 0.5)).toBeCloseTo(0);
    expect(lerpHeading(null, 90, 0.2)).toBe(90);
    expect(lerpHeading(90, null, 0.2)).toBeNull();
  });

  it('si llega otro dato a mitad de camino, pasa por el anterior en vez de cortar la esquina', () => {
    const m = new TruckMotion();
    const corner = { lat: -25.3, lon: -57.59 };
    m.receive([truck({ lat: -25.3, lon: -57.6, gpsTime: gps(0) })], 0, yes);
    m.receive([truck({ ...corner, gpsTime: gps(10) })], 0, yes);
    m.receive([truck({ lat: -25.29, lon: -57.59, gpsTime: gps(20) })], 5000, yes);
    for (let now = 5000; now < 15_000; now += 50) {
      const p = m.position('t1', now)!;
      expect(Math.abs(p.lat + 25.3) < 1e-9 || Math.abs(p.lon + 57.59) < 1e-9).toBe(true);
    }
  });

  it('en la curva apunta hacia donde va la calle', () => {
    const m = new TruckMotion();
    m.receive([truck({ lat: -25.3, lon: -57.6, headingDeg: 90, gpsTime: gps(0) })], 0, yes);
    m.receive([truck({ lat: -25.29, lon: -57.59, headingDeg: 0, gpsTime: gps(10) })], 0, yes);
    m.reroute('t1', [[-57.6, -25.3], [-57.59, -25.3], [-57.59, -25.29]], 0);
    expect(m.position('t1', 4000)!.facing).toBeCloseTo(90, 0);
    expect(m.position('t1', 9000)!.facing! % 360).toBeCloseTo(0, 0);
  });

  it('hacia dónde apunta: rumbo, si no el último tramo, y quieto el que traía', () => {
    const m = new TruckMotion();
    const facing = () => m.position('t1', 9e9)!.facing;
    m.receive([truck({ ...A, headingDeg: null, gpsTime: gps(0) })], 0, yes);
    expect(facing()).toBeNull();
    m.orient('t1', 45);
    expect(facing()).toBe(45);
    m.receive([truck({ ...B, headingDeg: null, gpsTime: gps(10) })], 0, yes);
    expect(facing()).toBeCloseTo(90, 0);
    m.receive([truck({ ...B, lat: -25.30001, headingDeg: 270, stopped: true, gpsTime: gps(20) })], 99_999, yes);
    expect(facing()).toBeCloseTo(90, 0);
    m.receive([truck({ ...A, headingDeg: 270, gpsTime: gps(30) })], 200_000, yes);
    expect(facing()).toBe(270);
  });
});
