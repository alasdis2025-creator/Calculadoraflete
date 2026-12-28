import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';
import { detectStops, haversineM, nextIntervalS, processTrack, retryDelayS, simplify, TrackAccumulator } from '../src/gps/index.ts';
import { DEFAULT_TRACKING as CFG } from '../src/types.ts';
import type { Geofence, GpsPoint, TrackResult } from '../src/types.ts';

// ───────── Simulador: el camión se mueve en un plano en metros; la distancia real se calcula ahí, sin usar el motor ─────────
type XY = [number, number];
interface Leg { to: XY; speedMps: number }
interface Pause { pauseS: number }
interface SimOptions { stepS: number; noiseM?: number; /** 0 = ruido blanco; cerca de 1 = deriva lenta. */ drift?: number; accuracyM?: number | null; seed?: number }

const LAT0 = -25.3;
const LON0 = -57.6;
const T0 = Date.parse('2026-03-02T09:00:00Z') / 1000;
const RAD = Math.PI / 180;
const A = 6378137;
const E2 = 0.00669437999014;

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Metros este/norte a coordenadas, con los radios WGS84. */
function geo([x, y]: XY): { lat: number; lon: number } {
  const w0 = 1 - E2 * Math.sin(LAT0 * RAD) ** 2;
  const lat = LAT0 + y / ((A * (1 - E2)) / w0 ** 1.5) / RAD;
  const n = A / Math.sqrt(1 - E2 * Math.sin(lat * RAD) ** 2);
  return { lat, lon: LON0 + x / (n * Math.cos(lat * RAD)) / RAD };
}

const iso = (s: number): string => new Date((T0 + s) * 1000).toISOString();

function point(i: number, tS: number, at: XY, extra: Partial<GpsPoint> = {}): GpsPoint {
  return {
    id: `p${String(i).padStart(5, '0')}`, tripId: 'viaje', truckId: 'camion', seq: i, ...geo(at), deviceTime: iso(tS), accuracyM: 8, speedMps: null,
    headingDeg: null, altitudeM: null, source: 'APP_ANDROID', batteryPct: 80, online: true, mocked: false, ...extra,
  };
}

function drive(start: XY, plan: (Leg | Pause)[], o: SimOptions): { points: GpsPoint[]; realM: number; durationS: number } {
  const parts: { from: XY; to: XY; v: number; s: number }[] = [];
  let at = start;
  let realM = 0;
  for (const p of plan) {
    if ('pauseS' in p) { parts.push({ from: at, to: at, v: 0, s: p.pauseS }); continue; }
    const m = Math.hypot(p.to[0] - at[0], p.to[1] - at[1]);
    parts.push({ from: at, to: p.to, v: p.speedMps, s: m / p.speedMps });
    realM += m;
    at = p.to;
  }
  const durationS = parts.reduce((s, p) => s + p.s, 0);
  const rnd = random(o.seed ?? 1);
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()) * (o.noiseM ?? 0);
  const c = o.drift ?? 0;
  let nx = gauss();
  let ny = gauss();
  const points: GpsPoint[] = [];
  let k = 0;
  let before = 0;
  for (let i = 0; ; i++) {
    const t = Math.min(i * o.stepS, durationS);
    while (k < parts.length - 1 && t > before + parts[k]!.s) { before += parts[k]!.s; k++; }
    const p = parts[k]!;
    const f = p.s === 0 ? 1 : Math.min(1, (t - before) / p.s);
    nx = c * nx + Math.sqrt(1 - c * c) * gauss();
    ny = c * ny + Math.sqrt(1 - c * c) * gauss();
    points.push(point(i, t, [p.from[0] + (p.to[0] - p.from[0]) * f + nx, p.from[1] + (p.to[1] - p.from[1]) * f + ny], {
      speedMps: p.v, accuracyM: o.accuracyM === undefined ? Math.max(4, 1.5 * (o.noiseM ?? 0)) : o.accuracyM,
    }));
    if (t >= durationS) return { points, realM, durationS };
  }
}

/** Polígono de ruta de ~98 km. */
const HIGHWAY: XY[] = [[22000, 9000], [41000, 3000], [60000, 18000], [52000, 30000], [30000, 34000]];
const highway = (kmh: number): Leg[] => HIGHWAY.map((to) => ({ to, speedMps: kmh / 3.6 }));

const live = (points: GpsPoint[]): number => {
  const acc = new TrackAccumulator(CFG);
  for (const p of points) acc.push(p);
  return acc.distanceM;
};
const verdict = (r: TrackResult, id: string): string | undefined => r.verdicts.find((v) => v.id === id)?.verdict;
const errorPct = (measured: number, real: number): number => (measured / real - 1) * 100;

/** Peor error de varias semillas; además exige que el acumulador en vivo dé lo mismo. */
function worstError(t: TestContext, name: string, run: (seed: number) => { points: GpsPoint[]; realM: number }): number {
  const errors = [1, 2, 3, 4, 5, 6].map((seed) => {
    const { points, realM } = run(seed);
    const { distanceM } = processTrack(points, CFG);
    assert.equal(live(points), distanceM);
    return errorPct(distanceM, realM);
  });
  t.diagnostic(`${name}: error entre ${Math.min(...errors).toFixed(2)} % y ${Math.max(...errors).toFixed(2)} %`);
  return Math.max(...errors.map(Math.abs));
}

describe('distancia', () => {
  test('haversineM: un grado de latitud y simetría', () => {
    assert.ok(Math.abs(haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }) - 111195) < 1);
    const [a, b] = [{ lat: -25.28, lon: -57.63 }, { lat: -27.33, lon: -55.87 }];
    assert.equal(haversineM(a, b), haversineM(b, a));
    assert.equal(haversineM(a, a), 0);
  });

  test('ruta a 80 km/h con ruido realista', (t) => {
    for (const [noiseM, stepS, limit] of [[0, 10, 0.2], [5, 5, 0.3], [5, 10, 0.3], [10, 10, 0.5], [15, 5, 1.5]] as const) {
      const e = worstError(t, `ruta, ruido ${noiseM} m, cada ${stepS} s`, (seed) => drive([0, 0], highway(80), { noiseM, stepS, seed }));
      assert.ok(e < limit, `ruido ${noiseM} m cada ${stepS} s: ${e.toFixed(2)} %`);
    }
  });

  test('ciudad con esquinas de 90° y paradas', (t) => {
    const plan: (Leg | Pause)[] = [];
    for (let i = 1; i <= 40; i++) {
      plan.push({ to: [Math.ceil(i / 2) * 400, Math.floor(i / 2) * 300], speedMps: 8 });
      if (i % 4 === 0) plan.push({ pauseS: 300 });
    }
    assert.ok(worstError(t, 'ciudad a 29 km/h, 10 paradas, cada 5 s', (seed) => drive([0, 0], plan, { noiseM: 5, stepS: 5, seed })) < 3);
    // Con un punto cada 10 s se cortan esquinas: queda corto por muestreo, no por el filtro.
    assert.ok(worstError(t, 'ciudad a 29 km/h, 10 paradas, cada 10 s', (seed) => drive([0, 0], plan, { noiseM: 5, stepS: 10, seed })) < 6);
  });

  test('marcha lenta: 8 km/h en camino de tierra suma', (t) => {
    const plan: Leg[] = [{ to: [2500, 0], speedMps: 2.22 }, { to: [4000, 2000], speedMps: 2.22 }, { to: [4000, 5000], speedMps: 2.22 }];
    for (const [noiseM, limit] of [[3, 3], [5, 4], [10, 6]] as const) {
      assert.ok(worstError(t, `8 km/h, ruido ${noiseM} m, cada 5 s`, (seed) => drive([0, 0], plan, { noiseM, stepS: 5, seed })) < limit);
    }
  });

  test('cola: avanza 25 m y espera 90 s, muchas veces', (t) => {
    const plan = Array.from({ length: 120 }, (_, i) => [{ to: [25 * (i + 1), 0] as XY, speedMps: 2.5 }, { pauseS: 90 }]).flat();
    assert.ok(worstError(t, 'cola de 3 km', (seed) => drive([0, 0], plan, { noiseM: 5, stepS: 5, seed })) < 15);
  });

  test('un equipo que informa siempre velocidad 0 no pierde el recorrido', () => {
    const { points, realM } = drive([0, 0], highway(60), { noiseM: 5, stepS: 5 });
    assert.ok(Math.abs(errorPct(processTrack(points.map((p) => ({ ...p, speedMps: 0 })), CFG).distanceM, realM)) < 2);
  });

  test('parado 2 horas con jitter de 10 a 30 m no suma kilómetros', (t) => {
    for (const noiseM of [10, 20, 30]) for (const drift of [0, 0.95]) for (const accuracyM of [undefined, 10]) {
      const meters = [1, 2, 3, 4, 5, 6].map((seed) => {
        const { points } = drive([0, 0], [{ pauseS: 7200 }], { noiseM, drift, accuracyM: accuracyM ?? Math.min(45, 1.5 * noiseM), stepS: 5, seed });
        const r = processTrack(points, CFG);
        assert.equal(live(points), r.distanceM);
        return r.distanceM;
      });
      const worst = Math.max(...meters);
      t.diagnostic(`parado 2 h, jitter ${noiseM} m, deriva ${drift}, precisión ${accuracyM ? 'mentida (10 m)' : 'honesta'}: máximo ${worst.toFixed(0)} m`);
      // Con precisión honesta, a lo sumo un tramo aislado; mintiendo (10 m declarados, 30 m reales), menos de medio km.
      assert.ok(worst < (accuracyM ? 500 : 200), `${worst} m`);
    }
  });

  test('una parada larga en medio no altera la medición del viaje', () => {
    const plan = [{ to: [20000, 0] as XY, speedMps: 20 }, { pauseS: 7200 }, { to: [40000, 0] as XY, speedMps: 20 }];
    const { points, realM } = drive([0, 0], plan, { noiseM: 10, stepS: 5 });
    assert.ok(Math.abs(processTrack(points, CFG).distanceM - realM) < 300);
  });
});

describe('filtro', () => {
  const clean = drive([0, 0], [{ to: [12000, 0], speedMps: 20 }], { noiseM: 3, stepS: 10 });
  const base = processTrack(clean.points, CFG);
  const change = (i: number, extra: Partial<GpsPoint>): GpsPoint[] => clean.points.map((p, k) => (k === i ? { ...p, ...extra } : p));

  test('viaje limpio: ningún rechazo y cobertura total', () => {
    assert.deepEqual([base.rejectedPoints, base.validPoints, base.gaps.length, base.coverage], [0, clean.points.length, 0, 1]);
    assert.equal(base.cumulative.at(-1)!.distanceM, base.distanceM);
    assert.ok(base.cumulative.every((c, i) => i === 0 || c.distanceM >= base.cumulative[i - 1]!.distanceM));
  });

  for (const [name, extra, expected] of [
    ['0,0', { lat: 0, lon: 0 }, 'COORDENADA_INVALIDA'],
    ['latitud fuera de rango', { lat: 95 }, 'COORDENADA_INVALIDA'],
    ['NaN', { lon: NaN }, 'COORDENADA_INVALIDA'],
    ['hora ilegible', { deviceTime: 'ayer' }, 'COORDENADA_INVALIDA'],
    ['impreciso', { accuracyM: 800 }, 'IMPRECISO'],
    ['precisión negativa (iOS)', { accuracyM: -1 }, 'IMPRECISO'],
    ['simulado', { mocked: true }, 'SIMULADO'],
    ['salto de 50 km', geo([6000, 50000]), 'SALTO_IMPOSIBLE'],
    ['pico de 330 m que no supera la velocidad máxima', geo([6020, 330]), 'SALTO_IMPOSIBLE'],
    ['pico de 380 m hacia atrás', geo([5640, 0]), 'SALTO_IMPOSIBLE'],
  ] as [string, Partial<GpsPoint>, string][]) {
    test(`punto malo aislado: ${name}`, () => {
      const points = change(30, extra);
      const r = processTrack(points, CFG);
      assert.equal(verdict(r, points[30]!.id), expected);
      assert.equal(r.rejectedPoints, 1, 'no arrastra a los siguientes');
      assert.ok(Math.abs(r.distanceM - base.distanceM) < 30, `${r.distanceM} vs ${base.distanceM}`);
      assert.equal(live(points), r.distanceM);
    });
  }

  test('sin dato de precisión se acepta', () => {
    const r = processTrack(clean.points.map((p) => ({ ...p, accuracyM: null })), CFG);
    assert.equal(r.rejectedPoints, 0);
    assert.ok(Math.abs(errorPct(r.distanceM, clean.realM)) < 1);
  });

  test('otro id con el mismo instante y posición es DUPLICADO', () => {
    const copy = { ...clean.points[20]!, id: 'x-copia' };
    const r = processTrack([...clean.points, copy], CFG);
    assert.equal(verdict(r, copy.id), 'DUPLICADO');
    assert.equal(r.distanceM, base.distanceM);
  });

  test('primer punto malo: el motor se recupera', () => {
    for (const [i, extra] of [[0, geo([0, 80000])], [0, geo([-5000, 3000])], [0, geo([0, 700])], [0, geo([-500, 0])], [0, { deviceTime: '1970-01-01T00:00:05Z' }]] as [number, Partial<GpsPoint>][]) {
      const points = change(i, extra);
      const r = processTrack(points, CFG);
      assert.equal(r.rejectedPoints, 1);
      assert.ok(!['OK', 'RUIDO_DETENIDO'].includes(verdict(r, points[0]!.id)!));
      assert.equal(r.gaps.length, 0);
      assert.ok(r.coverage > 0.98);
      assert.ok(Math.abs(r.distanceM - base.distanceM) < 250);
      assert.equal(live(points), r.distanceM);
    }
  });

  test('dos primeros puntos malos', () => {
    const points = clean.points.map((p, i) => (i < 2 ? { ...p, ...geo([90000 + i * 10, 0]) } : p));
    const r = processTrack(points, CFG);
    assert.equal(r.rejectedPoints, 2);
    assert.ok(Math.abs(r.distanceM - base.distanceM) < 450);
  });

  test('posición corrida que se sostiene: los metros del salto se informan y no se suman', () => {
    const points = clean.points.map((p, i) => (i >= 30 ? { ...p, ...geo([6000 + (i - 30) * 200, 30000]) } : p));
    const r = processTrack(points, CFG);
    assert.equal(r.rejectedPoints, 0);
    assert.equal(r.gaps.length, 1);
    assert.ok(Math.abs(r.gaps[0]!.straightM - 30000) < 100);
    assert.ok(r.distanceM < clean.realM);
  });

  test('reloj atrasado 5 minutos a mitad del viaje no infla la distancia', () => {
    const points = clean.points.map((p, i) => (i >= 30 ? { ...p, deviceTime: iso(i * 10 - 300) } : p));
    assert.ok(processTrack(points, CFG).distanceM <= clean.realM * 1.01);
  });

  test('en vivo: reenvío, punto viejo y reloj adelantado', () => {
    const acc = new TrackAccumulator(CFG);
    for (const p of clean.points.slice(0, 20)) acc.push(p);
    const before = acc.distanceM;
    assert.equal(acc.push(clean.points[19]!), 'DUPLICADO');
    assert.equal(acc.push({ ...clean.points[5]!, id: 'tardio' }), 'FUERA_DE_ORDEN');
    acc.push({ ...clean.points[19]!, id: 'futuro', deviceTime: '2031-01-01T00:00:00Z' });
    assert.equal(acc.distanceM, before);
    for (const p of clean.points.slice(20)) assert.equal(acc.push(p), 'OK');
    assert.equal(acc.distanceM, base.distanceM);
  });
});

describe('huecos', () => {
  const { points } = drive([0, 0], [{ to: [40000, 0], speedMps: 20 }], { noiseM: 3, stepS: 10 });
  // Sin puntos entre 600 s y 1200 s: 12 km de línea recta.
  const cut = points.filter((_, i) => i <= 60 || i >= 120);

  test('la línea recta se informa y no se suma', () => {
    const r = processTrack(cut, CFG);
    assert.equal(r.gaps.length, 1);
    const [gap] = r.gaps;
    assert.deepEqual([gap!.fromPointId, gap!.toPointId, gap!.durationS], [points[60]!.id, points[120]!.id, 600]);
    assert.ok(Math.abs(gap!.straightM - 12000) < 30);
    assert.ok(Math.abs(r.distanceM - 28000) < 60, String(r.distanceM));
    assert.ok(Math.abs(r.coverage - 0.7) < 0.001);
    assert.equal(live(cut), r.distanceM);
  });

  test('puntos imprecisos no tapan un hueco, ni en medio ni al principio', () => {
    const middle = processTrack(points.map((p, i) => (i > 60 && i < 120 ? { ...p, accuracyM: 500 } : p)), CFG);
    assert.equal(middle.gaps.length, 1);
    assert.ok(Math.abs(middle.coverage - 0.7) < 0.001);
    const start = processTrack(points.map((p, i) => (i < 60 ? { ...p, accuracyM: 500 } : p)), CFG);
    assert.equal(start.gaps.length, 0);
    assert.ok(Math.abs(start.coverage - 0.7) < 0.001);
  });

  test('primer punto malo al recuperar la señal', () => {
    const r = processTrack(cut.map((p) => (p.id === points[120]!.id ? { ...p, ...geo([30000, 25000]) } : p)), CFG);
    assert.equal(r.gaps.length, 1);
    assert.equal(r.gaps[0]!.toPointId, points[121]!.id);
    assert.equal(r.rejectedPoints, 1);
  });

  test('exactamente gapS no es hueco', () => {
    const r = processTrack([point(0, 0, [0, 0]), point(1, CFG.gapS, [1000, 0]), point(2, 2 * CFG.gapS + 1, [2000, 0])], CFG);
    assert.equal(r.gaps.length, 1);
    assert.ok(Math.abs(r.distanceM - 1000) < 1);
  });
});

describe('determinismo y reinicio', () => {
  const plan = [{ to: [9000, 0] as XY, speedMps: 18 }, { pauseS: 1500 }, { to: [9000, 4000] as XY, speedMps: 2.5 }, { to: [30000, 9000] as XY, speedMps: 22 }];
  const { points } = drive([0, 0], plan, { noiseM: 8, stepS: 5, seed: 7 });
  const messy = points.filter((_, i) => i < 500 || i > 560).map((p, i) => ({
    ...p, ...(i % 97 === 5 ? geo([i * 10, 40000]) : {}), accuracyM: i % 61 === 3 ? 300 : p.accuracyM, mocked: i % 211 === 9,
  }));

  test('mismo resultado con desorden y reenvíos', () => {
    const expected = processTrack(messy, CFG);
    assert.ok(expected.rejectedPoints > 20 && expected.gaps.length === 1);
    for (const seed of [1, 2, 3]) {
      const rnd = random(seed);
      const shuffled = [...messy, ...messy.filter(() => rnd() < 0.3)].map((p) => ({ p: { ...p }, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.p);
      assert.deepEqual(processTrack(shuffled, CFG), expected);
      assert.deepEqual(detectStops(shuffled, [], CFG, null), detectStops(messy, [], CFG, null));
    }
  });

  test('no modifica la entrada', () => {
    const copy = structuredClone(messy);
    processTrack(messy, CFG);
    assert.deepEqual(messy, copy);
  });

  test('en vivo coincide con el lote en cada punto del viaje', () => {
    const acc = new TrackAccumulator(CFG);
    messy.forEach((p, i) => {
      acc.push(p);
      if (i % 50 === 0) assert.equal(acc.distanceM, processTrack(messy.slice(0, i + 1), CFG).distanceM, `punto ${i}`);
    });
    assert.equal(acc.distanceM, processTrack(messy, CFG).distanceM);
  });

  test('200 viajes al azar con errores: en vivo igual al lote y acumulado sin retrocesos', (t) => {
    const rnd = random(99);
    const excess: number[] = [];
    for (let k = 0; k < 200; k++) {
      let at: XY = [0, 0];
      const speedMps = 2 + rnd() * 22;
      const route: (Leg | Pause)[] = Array.from({ length: 6 }, () => ({ to: (at = [at[0] + (rnd() - 0.3) * 6000, at[1] + (rnd() - 0.4) * 6000]), speedMps }));
      route.splice(3, 0, { pauseS: rnd() * 3000 });
      const sim = drive([0, 0], route, { stepS: k % 2 ? 5 : 10, noiseM: rnd() * 10, drift: k % 3 ? 0 : 0.9, seed: k + 1 });
      const broken = sim.points.filter(() => rnd() > 0.03).map((p) => {
        const q = rnd();
        if (q < 0.02) return { ...p, lat: p.lat + (rnd() - 0.5) * 0.02, lon: p.lon + (rnd() - 0.5) * 0.02 };
        if (q < 0.04) return { ...p, lat: p.lat + (rnd() - 0.5) * 3 };
        return q < 0.06 ? { ...p, accuracyM: 200 } : q < 0.07 ? { ...p, mocked: true } : q < 0.08 ? { ...p, lat: 0, lon: 0 } : p;
      });
      const r = processTrack(broken, CFG);
      assert.equal(live(broken), r.distanceM, `viaje ${k}`);
      assert.ok(r.cumulative.every((c, i) => Number.isFinite(c.distanceM) && (i === 0 || c.distanceM >= r.cumulative[i - 1]!.distanceM)));
      assert.ok(r.coverage >= 0 && r.coverage <= 1 && r.verdicts.every((v) => v.verdict));
      excess.push(errorPct(r.distanceM, sim.realM));
    }
    excess.sort((a, b) => a - b);
    t.diagnostic(`8 % de puntos dañados: error mediano ${excess[100]!.toFixed(2)} %, percentil 95 ${excess[190]!.toFixed(2)} %, máximo ${excess[199]!.toFixed(2)} %`);
    assert.ok(excess[190]! < 4 && excess[199]! < 12);
  });

  test('reiniciar la app en cualquier punto, con snapshot por JSON, no cambia nada', () => {
    let acc = new TrackAccumulator(CFG);
    let maxBytes = 0;
    for (const p of messy) {
      acc.push(p);
      const json = JSON.stringify(acc.snapshot());
      maxBytes = Math.max(maxBytes, json.length);
      acc = new TrackAccumulator(CFG, JSON.parse(json));
    }
    assert.equal(acc.distanceM, live(messy));
    assert.ok(maxBytes < 20000, `el estado no crece con el viaje: ${maxBytes} bytes`);
  });

  test('el snapshot es una copia, y uno inválido falla en vez de arrancar en cero', () => {
    const acc = new TrackAccumulator(CFG);
    for (const p of messy.slice(0, 100)) acc.push(p);
    const saved = acc.snapshot();
    const json = JSON.stringify(saved);
    for (const p of messy.slice(100, 200)) acc.push(p);
    assert.equal(JSON.stringify(saved), json);
    assert.throws(() => new TrackAccumulator(CFG, { sum: 3 }), /Snapshot/);
  });

  test('sin puntos, con uno y con ninguno válido', () => {
    const empty = { verdicts: [], distanceM: 0, gaps: [], coverage: 0, validPoints: 0, rejectedPoints: 0, cumulative: [] };
    assert.deepEqual(processTrack([], CFG), empty);
    assert.deepEqual(detectStops([], [], CFG, null), []);
    assert.equal(new TrackAccumulator(CFG).distanceM, 0);
    const one = processTrack([point(0, 0, [0, 0])], CFG);
    assert.deepEqual([one.distanceM, one.validPoints, one.coverage, one.cumulative.length], [0, 1, 0, 1]);
    const none = processTrack([point(0, 0, [0, 0], { mocked: true }), point(1, 10, [0, 0], { accuracyM: 900 })], CFG);
    assert.deepEqual([none.distanceM, none.validPoints, none.rejectedPoints, none.coverage], [0, 0, 2, 0]);
  });

  test('12 horas a un punto cada 5 s en menos de 1 s', (t) => {
    const long = drive([0, 0], Array.from({ length: 30 }, (_, i) => [{ to: [(i + 1) * 20000, (i % 2) * 5000] as XY, speedMps: 20 }, { pauseS: 450 }]).flat(), { noiseM: 6, stepS: 5 }).points.slice(0, 8640);
    assert.equal(long.length, 8640);
    const t0 = performance.now();
    processTrack(long, CFG);
    const t1 = performance.now();
    detectStops(long, [], CFG, null);
    const t2 = performance.now();
    t.diagnostic(`8.640 puntos: processTrack ${(t1 - t0).toFixed(0)} ms, detectStops ${(t2 - t1).toFixed(0)} ms`);
    assert.ok(t2 - t0 < 1000);
  });
});

describe('paradas', () => {
  const trip = (pauseS: number, o: Partial<SimOptions> = {}) =>
    drive([0, 0], [{ to: [10000, 0], speedMps: 20 }, { pauseS }, { to: [20000, 0], speedMps: 20 }], { noiseM: 6, stepS: 10, ...o });
  const fence = (extra: Partial<Geofence>): Geofence => ({ id: 'g', name: 'Lugar', kind: 'CLIENTE', ...geo([10000, 0]), radiusM: 100, ...extra });

  test('detecta una parada con su lugar, inicio y duración', () => {
    for (const [noiseM, drift] of [[3, 0], [10, 0], [20, 0], [15, 0.95]] as const) for (const seed of [1, 2, 3]) {
      const stops = detectStops(trip(900, { noiseM, drift, seed }).points, [], CFG, null);
      assert.equal(stops.length, 1, `ruido ${noiseM}, deriva ${drift}, semilla ${seed}: ${stops.length}`);
      const [s] = stops;
      assert.ok(Math.abs(s!.durationS - 900) <= 60, `${s!.durationS} s`);
      assert.ok(Math.abs(Date.parse(s!.startedAt) / 1000 - T0 - 500) <= 60);
      assert.ok(haversineM(s!, geo([10000, 0])) < 25);
      assert.deepEqual([s!.kind, s!.alert, s!.geofenceId], ['NORMAL', false, null]);
      assert.equal(Date.parse(s!.endedAt!) - Date.parse(s!.startedAt), s!.durationS * 1000);
    }
  });

  test('un semáforo, la marcha lenta y la ruta no son paradas', () => {
    assert.deepEqual(detectStops(trip(100).points, [], CFG, null), []);
    assert.deepEqual(detectStops(drive([0, 0], [{ to: [6000, 0], speedMps: 2.22 }], { noiseM: 5, stepS: 5 }).points, [], CFG, null), []);
    assert.deepEqual(detectStops(drive([0, 0], highway(80), { noiseM: 10, stepS: 10 }).points, [], CFG, null), []);
  });

  test('un rebote de posición no parte la parada', () => {
    const points = trip(1500).points.map((p, i) => (i === 100 || i === 120 || i === 121 ? { ...p, ...geo([10150, 40]) } : p));
    assert.equal(detectStops(points, [], CFG, null).length, 1);
  });

  test('clasificación: destino, depósito y después duración', () => {
    const { points } = trip(3600);
    const kind = (fences: Geofence[], s = 3600): unknown[] => {
      const [stop] = detectStops(s === 3600 ? points : trip(s).points, fences, CFG, null);
      return [stop!.kind, stop!.alert, stop!.geofenceId];
    };
    const depot = fence({ id: 'dep', kind: 'DEPOSITO' });
    const dest = fence({ id: 'des', isDestination: true, ...geo([10060, 0]) });
    assert.deepEqual(kind([depot, dest]), ['EN_DESTINO', false, 'des']);
    assert.deepEqual(kind([fence({}), depot]), ['EN_DEPOSITO', false, 'dep']);
    assert.deepEqual(kind([fence({ id: 'cli' })]), ['PROLONGADA', false, 'cli']);
    assert.deepEqual(kind([fence({ ...geo([15000, 0]) })]), ['POSIBLE_INCIDENCIA', true, null]);
    assert.deepEqual(kind([], 1500), ['PROLONGADA', false, null]);
    assert.deepEqual(kind([], 600), ['NORMAL', false, null]);
  });

  test('una pérdida de señal no prueba detención', () => {
    // Dos puntos en el mismo lugar separados por una hora.
    assert.deepEqual(detectStops([point(0, 0, [0, 0]), point(1, 10, [0, 0]), point(2, 3600, [0, 0]), point(3, 3610, [0, 0])], [], CFG, null), []);
    // 60 min parado con 40 min sin señal en medio: dos paradas cortas demostradas, sin alerta.
    const { points } = trip(3600);
    const stops = detectStops(points.filter((_, i) => i < 110 || i > 350), [], CFG, null);
    assert.deepEqual(stops.map((s) => [s.kind, s.alert]), [['NORMAL', false], ['NORMAL', false]]);
    assert.ok(stops.reduce((s, x) => s + x.durationS, 0) < 1260);
  });

  test('viaje en curso: abierta solo si hay datos recientes, y sin alerta por tiempo no visto', () => {
    const { points } = drive([0, 0], [{ to: [10000, 0], speedMps: 20 }, { pauseS: 2690 }], { noiseM: 5, stepS: 10 });
    const end = 500 + 2690;
    const [open] = detectStops(points, [], CFG, iso(end + 100));
    assert.equal(open!.endedAt, null);
    assert.ok(Math.abs(open!.durationS - 2790) <= 20);
    assert.deepEqual([open!.kind, open!.alert], ['PROLONGADA', false]);
    const [silent] = detectStops(points, [], CFG, iso(end + 7200));
    assert.notEqual(silent!.endedAt, null);
    assert.ok(silent!.durationS <= 2690);
    const [finished] = detectStops(points, [], CFG, null);
    assert.notEqual(finished!.endedAt, null);
  });
});

describe('captura, reintentos y dibujo', () => {
  const s = { speedKmh: 60, accuracyM: 8, batteryPct: 80, charging: false };

  test('nextIntervalS', () => {
    assert.equal(nextIntervalS(s, CFG), 10);
    assert.equal(nextIntervalS({ ...s, speedKmh: 1 }, CFG), 60);
    assert.equal(nextIntervalS({ ...s, speedKmh: null }, CFG), 10);
    assert.equal(nextIntervalS({ ...s, speedKmh: 1, accuracyM: 300 }, CFG), 10);
    assert.equal(nextIntervalS({ ...s, batteryPct: 15 }, CFG), 30);
    assert.equal(nextIntervalS({ ...s, batteryPct: 15, charging: true }, CFG), 10);
    const saving = nextIntervalS({ ...s, speedKmh: 0, batteryPct: 15 }, CFG);
    assert.ok(saving > 60 && saving < CFG.gapS, 'ahorrar batería no debe fabricar huecos');
  });

  test('retryDelayS crece, se topa y dispersa', () => {
    assert.deepEqual([0, 1, 2, 3].map((n) => retryDelayS(n, CFG, 0)), [2.5, 5, 10, 20]);
    assert.ok(retryDelayS(3, CFG, 0.9) > retryDelayS(3, CFG, 0.1));
    for (const n of [10, 1000]) assert.ok(retryDelayS(n, CFG, 0.999) <= CFG.syncRetryMaxS && retryDelayS(n, CFG, 0) > 0);
  });

  test('simplify conserva extremos y esquinas', () => {
    const line = [[0, 0], [100, 2], [200, 0], [200, 300], [203, 400]].map((p) => geo(p as XY));
    assert.deepEqual(simplify(line, 10), [line[0], line[2], line[4]]);
    assert.deepEqual(simplify(line, 0), line);
    assert.deepEqual(simplify([], 10), []);
  });
});
