import { describe, expect, it } from 'vitest';
import { trailFeatures } from './features.ts';
import { mercatorY } from './geo.ts';
import { lineWidthAt } from './overlay.ts';
import { Quality } from './quality.ts';
import { STRIDE, ribbon } from './trail-light.ts';
import { MAX_GROUP_ZOOM, groupTrucks } from './truck-groups.ts';
import { TRUCK_DIMS, truckGeometry } from './truck-model.ts';
import { TrailBook, bearing, metersBetween, splitLine, lastMeters } from './truck-path.ts';
import type { Pt } from './truck-path.ts';
import { FAR_PX, TRUCK_LENGTH_M, TRUCK_SIZES, leanRad, truckScale } from './truck-scale.ts';

/** Puntos sobre una recta de oeste a este, cada `step` grados (0,001 son unos 100 m). */
const line = (n: number, from = -57.6, step = 0.001): Pt[] => Array.from({ length: n }, (_, i) => [from + i * step, -25.3]);

describe('modelos', () => {
  it('miden lo que dicen, apoyan en el piso y son livianos', () => {
    for (const size of TRUCK_SIZES) {
      const g = truckGeometry(size);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(Math.abs(max.y - min.y - TRUCK_DIMS[size].length)).toBeLessThan(0.4);
      expect(min.z).toBeCloseTo(0, 1);
      expect(g.getAttribute('position').count / 3).toBeLessThan(4000);
      expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    }
  });

  it('de lejos tamaño fijo, de cerca escala real, sin saltos', () => {
    for (const size of TRUCK_SIZES) {
      expect(truckScale(size, 1e-4).lengthPx).toBeCloseTo(FAR_PX[size], 3);
      expect(truckScale(size, 50).lengthPx / (TRUCK_LENGTH_M[size] * 50)).toBeCloseTo(1, 2);
      let last = 0;
      for (let z = 4; z < 22; z += 0.1) {
        const { lengthPx } = truckScale(size, 2 ** z / 70_000);
        expect(lengthPx).toBeGreaterThanOrEqual(last);
        last = lengthPx;
      }
    }
    expect(leanRad(0)).toBeGreaterThan(0.7);
    expect(leanRad(55)).toBe(0);
  });
});

describe('recorrido detrás del camión', () => {
  const trail = (...lines: Pt[][]) => [{ truckId: 't', tripId: 'v', lines }];

  it('la línea termina donde está dibujado el camión, no en el último dato', () => {
    const b = new TrailBook();
    const at: Pt = [-57.5955, -25.3];
    b.setTrails(trail(line(10)), () => at);
    expect(b.lines()[0]!.fixed.at(-1)![0]).toBeCloseTo(at[0], 9);
    const tail = b.tail('t', [-57.593, -25.3]);
    expect(tail.at(-1)).toEqual([-57.593, -25.3]);
    expect(Math.max(...tail.map((p) => p[0]))).toBeLessThanOrEqual(-57.593);
  });

  it('sigue con las posiciones en vivo si son consecutivas', () => {
    const b = new TrailBook();
    const pts = line(10);
    b.received('t', [pts[4]!], false);
    b.received('t', [pts[5]!], true);
    // El recorrido llegó hasta el punto 4; el 5 ya se vio en vivo.
    b.setTrails(trail(pts.slice(0, 5)), () => pts[4]!);
    b.received('t', [pts[6]!], true);
    expect(b.ahead('t', pts[4]!)).toEqual([pts[5], pts[6]]);
    expect(b.tail('t', pts[6]!).length).toBeGreaterThanOrEqual(3);
  });

  it('con calles, el camino en vivo incluye las esquinas y la unión tolera una corrección chica', () => {
    const b = new TrailBook();
    const pts = line(10);
    b.received('t', [pts[4]!], false);
    b.received('t', [[pts[5]![0], pts[5]![1]], pts[6]!], true);
    const nudged = pts.slice(0, 5).map(([x, y]) => [x, y + 0.0001] as Pt);
    b.setTrails(trail(nudged), () => pts[4]!);
    expect(b.ahead('t', pts[4]!)).toEqual([pts[5], pts[6]]);
  });

  it('un hueco corta: no une el recorrido viejo con la posición nueva', () => {
    const b = new TrailBook();
    const pts = line(5);
    b.received('t', [pts[4]!], false);
    b.setTrails(trail(pts), () => pts[4]!);
    const far: Pt = [-57.4, -25.3];
    b.received('t', [far], false);
    expect(b.tail('t', far)).toEqual([]);
    b.setTrails(trail(pts), () => far);
    expect(b.tail('t', far)).toEqual([]);
  });

  it('cada tramo entre huecos es una línea aparte', () => {
    const b = new TrailBook();
    b.setTrails(trail(line(3), line(3, -57.5), line(1)), () => null);
    const { features } = trailFeatures(b.lines(), () => '#123456');
    expect(features.map((f) => [f.geometry.coordinates.length, f.properties.actual])).toEqual([[3, false], [3, true]]);
  });

  it('dirección y corte', () => {
    expect(bearing([-57.6, -25.3], [-57.6, -25.2])).toBeCloseTo(0);
    expect(bearing([-57.6, -25.3], [-57.5, -25.3])).toBeCloseTo(90, 0);
    expect(splitLine(line(3), [-57.6, -25.29])).toBeNull();
    const s = splitLine(line(3), [-57.5985, -25.3001])!;
    expect(metersBetween(s.done.at(-1)!, s.rest[0]!)).toBe(0);
  });
});

describe('línea del recorrido', () => {
  it('la cinta de la luz mide la línea y termina en el camión', () => {
    const at = (r: ReturnType<typeof ribbon>, v: number, k: number) => r.vertices[v * STRIDE + k]!;
    const bent: Pt[] = [[-57.6, -25.3], [-57.5, -25.3], [-57.5, -25.3], [-57.5, -25.2]];
    const r = ribbon([{ points: bent, phase: 0.3 }], [0, 0], true), n = r.vertices.length / STRIDE;
    // El punto repetido no cuenta: quedan 3, con dos lados cada uno.
    expect([n, r.indices.length]).toEqual([6, 12]);
    expect(Math.max(...r.indices)).toBeLessThan(n);
    expect(at(r, 0, 5)).toBeCloseTo(r.length, 6);
    expect(at(r, n - 1, 5)).toBe(0);
    for (const x of r.vertices) expect(Number.isFinite(x)).toBe(true);
  });
  it('no arma cinta sin recorrido, ni une dos camiones', () => {
    expect(ribbon([{ points: [] }, { points: [[-57.6, -25.3]] }], [0, 0]).indices).toHaveLength(0);
    const two = ribbon([{ points: line(3) }, { points: line(3, -56) }], [0, 0]);
    expect(two.indices).toHaveLength(24);
    for (let k = 0; k < 24; k += 3) expect(new Set([...two.indices.slice(k, k + 3)].map((v) => v < 6)).size).toBe(1);
  });
  it('saltear puntos muy juntos conserva las dos puntas', () => {
    const road = line(50), cut = lastMeters(road, 1e6, 450);
    expect(cut.length).toBeLessThan(15);
    expect([cut[0], cut.at(-1)]).toEqual([road[0], road.at(-1)]);
  });
  it('la luz corre por los últimos metros, siempre del mismo largo', () => {
    const road: [number, number][] = [[-57.6, -25.3], [-57.5, -25.3], [-57.4, -25.3]], total = metersBetween(road[0]!, road[2]!);
    const cut = lastMeters(road, 15_000);
    expect(cut.at(-1)).toEqual(road[2]);
    expect(cut.slice(1).reduce((m, p, i) => m + metersBetween(cut[i]!, p), 0)).toBeCloseTo(15_000, -1);
    expect(lastMeters(road, total * 2)).toEqual(road);
  });
  it('engorda al acercarse, sin saltos', () => {
    let last = 0;
    for (let z = 3; z < 20; z += 0.1) {
      const w = lineWidthAt(4, z);
      expect(w).toBeGreaterThanOrEqual(last);
      expect(w - last).toBeLessThan(last ? 0.2 : 4);
      last = w;
    }
  });
});

describe('grupos', () => {
  const near = [{ id: 'a', lat: -25.3, lon: -57.6 }, { id: 'b', lat: -25.301, lon: -57.601 }, { id: 'c', lat: -27, lon: -56 }];
  it('junta los que se taparían y deja sueltos los demás', () => {
    const { groups, single } = groupTrucks(near, 9);
    expect(groups.map((g) => g.ids)).toEqual([['a', 'b']]);
    expect(single).toEqual(['c']);
  });
  it('el círculo se corre para no tapar a un camión con ficha', () => {
    const [g] = groupTrucks(near, 9, [{ lat: -25.3, lon: -57.6 }]).groups;
    const k = (512 * 2 ** 9) / 360;
    expect(Math.hypot((g!.lon + 57.6) * k, (mercatorY(g!.lat) - mercatorY(-25.3)) * k)).toBeCloseTo(60, 3);
  });
  it('de cerca no agrupa y el orden de llegada no cambia el resultado', () => {
    expect(groupTrucks(near, MAX_GROUP_ZOOM).groups).toEqual([]);
    expect(groupTrucks([...near].reverse(), 9)).toEqual(groupTrucks(near, 9));
  });
});

describe('nitidez', () => {
  /** `n` cuadros seguidos; devuelve la hora del último. */
  const run = (q: Quality, from: number, n: number, gap: number, cpu: number, busy = true) => { let t = from; for (let k = 0; k < n; k++) q.frame(t += gap, cpu, busy); return t; };
  it('no toca nada si va fluido, y en una pantalla común no hay a dónde bajar', () => {
    const q = new Quality(3);
    run(q, 1000, 600, 16.7, 5);
    expect(q.ratio).toBe(2);
    expect(new Quality(1).ratio).toBe(1);
  });
  it('baja de a un nivel si no da la placa de video, y vuelve a probar después', () => {
    const q = new Quality(2.6);
    let t = run(q, 1000, 13, 34, 4);
    expect(q.ratio).toBe(1.6);
    t = run(q, t, 500, 16.7, 4);
    expect(q.ratio).toBe(1.6);
    run(q, t, 1500, 16.7, 4);
    expect(q.ratio).toBe(2);
  });
  it('si lo que no da es el procesador no pierde nitidez: baja el ritmo un rato', () => {
    const q = new Quality(2.6), t = run(q, 1000, 30, 40, 30);
    expect(q.ratio).toBe(2);
    expect([q.calm(t), q.calm(t + 9000)]).toEqual([true, false]);
  });
  it('las pausas con el mapa quieto no cuentan como lentitud', () => {
    const q = new Quality(2.6);
    run(q, 1000, 60, 900, 4);
    run(q, 90_000, 60, 100, 4, false);
    expect(q.ratio).toBe(2);
  });
});
