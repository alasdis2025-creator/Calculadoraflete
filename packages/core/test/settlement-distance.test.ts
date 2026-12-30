import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceToleranceM, SettlementError, validateDistance } from '../src/settlement/index.ts';
import { DEFAULT_VALIDATION } from '../src/types.ts';
import type { DistanceInput, DistanceIssue } from '../src/types.ts';

/** Viaje sano de 100 km, sin ruta planificada. */
const ok: DistanceInput = { odometerStartKm: 1000, odometerEndKm: 1100, gpsM: 98000, coverage: 0.97, validPoints: 500, mockedPoints: 0, routeM: null };
/** Las reglas con odómetro; las de solo GPS van al final. */
const cfg = { ...DEFAULT_VALIDATION, useOdometer: true };
const run = (o: Partial<DistanceInput> = {}) => validateDistance({ ...ok, ...o }, cfg);
const reasons = (o: Partial<DistanceInput>): DistanceIssue[] => run(o).issues.filter((i) => i.severity === 'REVISION').map((i) => i.code);
/** Viaje de `odoM` metros según odómetro y `gpsM` según GPS. */
const pair = (odoM: number, gpsM: number) => run({ odometerStartKm: 1000, odometerEndKm: 1000 + odoM / 1000, gpsM });

test('coinciden y hay cobertura: sugiere el odómetro, no el GPS ni un promedio', () => {
  const r = run();
  assert.deepEqual({ ...r, issues: r.issues.map((i) => [i.code, i.severity]) }, {
    odometerM: 100000, gpsM: 98000, routeM: null, diffPct: 2, issues: [['RUTA_NO_DISPONIBLE', 'INFO']], suggestedM: 100000, needsReview: false,
  });
});

test('tolerancia: se cumplen porcentaje y km a la vez, con piso de resolución', () => {
  const expected: [number, number][] = [[0, 100], [1000, 100], [2000, 100], [8000, 400], [100000, 5000], [200000, 10000], [1000000, 10000]];
  for (const [ref, tol] of expected) assert.equal(distanceToleranceM(ref, cfg), tol, `${ref} m`);
});

test('viaje corto: "menos de 10 km de diferencia" no alcanza', () => {
  assert.equal(pair(8000, 7600).suggestedM, 8000);
  const r = pair(8000, 7599);
  assert.equal(r.suggestedM, null);
  assert.equal(r.needsReview, true);
  assert.match(r.issues[0]!.detail, /401 m.*400 m/);
  assert.equal(pair(8000, 1000).suggestedM, null);
});

test('viaje mínimo: rige la resolución del odómetro', () => {
  assert.equal(pair(500, 400).suggestedM, 500);
  assert.equal(pair(500, 399).suggestedM, null);
});

test('viaje largo: "menos del 5 %" no alcanza', () => {
  assert.equal(pair(1000000, 990000).suggestedM, 1000000);
  const r = pair(1000000, 989999); // 1 % de diferencia
  assert.equal(r.suggestedM, null);
  assert.equal(r.diffPct, 1);
});

test('GPS mayor que el odómetro: misma regla', () => {
  assert.equal(pair(95000, 100000).suggestedM, 95000);
  assert.equal(pair(94900, 100000).suggestedM, null);
  assert.equal(pair(94900, 100000).diffPct, 5.1);
});

test('odómetro faltante, que retrocede o excesivo', () => {
  for (const o of [{ odometerStartKm: null }, { odometerEndKm: null }, { odometerStartKm: null, odometerEndKm: null }]) {
    const r = run(o);
    assert.deepEqual(reasons(o), ['ODOMETRO_FALTANTE']);
    assert.deepEqual([r.odometerM, r.diffPct, r.suggestedM, r.needsReview], [null, null, null, true]);
  }
  const back = run({ odometerEndKm: 999.9 });
  assert.deepEqual(reasons({ odometerEndKm: 999.9 }), ['ODOMETRO_RETROCEDE']);
  assert.deepEqual([back.odometerM, back.diffPct, back.suggestedM], [null, null, null]);

  assert.deepEqual(reasons({ odometerEndKm: 3500, gpsM: 2495000 }), []);
  const far = run({ odometerEndKm: 3500.1, gpsM: 2495000 });
  assert.deepEqual(reasons({ odometerEndKm: 3500.1, gpsM: 2495000 }), ['ODOMETRO_EXCESIVO']);
  assert.deepEqual([far.suggestedM, far.needsReview], [2500100, true]); // dos fuentes coinciden, pero se revisa
});

test('lecturas con decimales no arrastran error de coma flotante', () => {
  assert.equal(run({ odometerStartKm: 0.1, odometerEndKm: 0.3, gpsM: 200 }).suggestedM, 200);
  assert.equal(run({ odometerStartKm: 123456.7, odometerEndKm: 123556.8, gpsM: 100000 }).suggestedM, 100100);
});

test('cobertura baja: no sugiere aunque los km coincidan; en el mínimo exacto sí', () => {
  assert.equal(run({ coverage: 0.9 }).suggestedM, 100000);
  const r = run({ coverage: 0.8999, gpsM: 100000 });
  assert.deepEqual([r.suggestedM, r.needsReview, r.diffPct], [null, true, 0]);
  assert.deepEqual(reasons({ coverage: 0.8999, gpsM: 100000 }), ['COBERTURA_BAJA']);
  assert.match(r.issues[0]!.detail, /89,9 %.*90,0 %/);
  assert.deepEqual(reasons({ coverage: 0.5, gpsM: 50000 }), ['COBERTURA_BAJA', 'DIFERENCIA_GPS_ODOMETRO']);
});

test('sin puntos suficientes no hay comparación ni diferencia inventada', () => {
  for (const validPoints of [0, 1]) {
    const r = run({ validPoints, gpsM: 0, coverage: 0 });
    assert.deepEqual(reasons({ validPoints, gpsM: 0, coverage: 0 }), ['GPS_INSUFICIENTE']);
    assert.deepEqual([r.diffPct, r.suggestedM, r.needsReview], [null, null, true]);
  }
  assert.equal(run({ validPoints: 2 }).suggestedM, 100000);
});

test('un solo punto simulado manda a revisión y anula la sugerencia', () => {
  const r = run({ mockedPoints: 1 });
  assert.deepEqual(reasons({ mockedPoints: 1 }), ['UBICACION_SIMULADA']);
  assert.deepEqual([r.suggestedM, r.needsReview], [null, true]);
});

test('ruta planificada: informa el desvío en ambos sentidos sin borrar los km medidos', () => {
  assert.deepEqual(reasons({ routeM: 100000 }), []);
  assert.deepEqual(reasons({ gpsM: 100000, odometerEndKm: 1115, routeM: 100000 }), ['DIFERENCIA_GPS_ODOMETRO']); // 15 % justo no es desvío
  const longer = run({ odometerEndKm: 1115.1, gpsM: 114000, routeM: 100000 });
  assert.deepEqual(longer.issues.map((i) => i.code), ['DESVIO_DE_RUTA']);
  assert.deepEqual([longer.suggestedM, longer.needsReview], [115100, true]);
  assert.deepEqual(reasons({ routeM: 200000 }), ['DESVIO_DE_RUTA']);
});

test('con cobertura baja el GPS no se usa para acusar un desvío', () => {
  assert.deepEqual(reasons({ gpsM: 50000, coverage: 0.5, routeM: 100000 }), ['COBERTURA_BAJA', 'DIFERENCIA_GPS_ODOMETRO']);
  assert.deepEqual(reasons({ odometerEndKm: null, gpsM: 130000, routeM: 100000 }), ['ODOMETRO_FALTANTE', 'DESVIO_DE_RUTA']);
});

test('camión que no se movió: cero contra cero coincide', () => {
  const r = pair(0, 0);
  assert.deepEqual([r.diffPct, r.suggestedM, r.needsReview], [0, 0, false]);
});

test('invariante: sin sugerencia siempre hay motivo; la sugerencia siempre es el odómetro', () => {
  for (const odometerEndKm of [null, 990, 1000, 1008, 1100, 4000]) for (const gpsM of [0, 7900, 98000.4, 2990000])
    for (const coverage of [0, 0.89, 0.9, 1]) for (const validPoints of [0, 1, 50]) for (const mockedPoints of [0, 3]) for (const routeM of [null, 8000, 100000]) {
      const r = run({ odometerEndKm, gpsM, coverage, validPoints, mockedPoints, routeM });
      if (r.suggestedM === null) assert.ok(r.needsReview && r.issues.some((i) => i.severity === 'REVISION'));
      else assert.ok(r.suggestedM === r.odometerM && Number.isInteger(r.suggestedM) && coverage >= 0.9 && mockedPoints === 0);
      assert.ok(Number.isInteger(r.gpsM));
    }
});

test('entradas y configuración inválidas', () => {
  const bad: Partial<DistanceInput>[] = [{ gpsM: NaN }, { gpsM: -1 }, { coverage: 1.01 }, { coverage: -0.1 }, { odometerStartKm: -1 }, { odometerEndKm: Infinity }, { validPoints: 1.5 }, { mockedPoints: -1 }, { routeM: 0 }];
  for (const o of bad) assert.throws(() => run(o), (e) => e instanceof SettlementError && e.code === 'DISTANCIA_INVALIDA', JSON.stringify(o));
  for (const o of [{ maxDiffPct: -1 }, { maxDiffKm: NaN }, { minCoverage: 90 }, { maxTripKm: Infinity }]) {
    assert.throws(() => validateDistance(ok, { ...cfg, ...o }), (e) => e instanceof SettlementError && e.code === 'CONFIGURACION_INVALIDA', JSON.stringify(o));
  }
});

const gps = (o: Partial<DistanceInput> = {}) => validateDistance({ odometerStartKm: null, odometerEndKm: null, gpsM: 120_000, coverage: 0.97, validPoints: 900, mockedPoints: 0, routeM: null, ...o }, DEFAULT_VALIDATION);
test('solo GPS: es la forma de trabajo de fábrica, y reconoce lo que midió sin pedir odómetro', () => {
  const v = gps();
  assert.equal(v.suggestedM, 120_000); assert.equal(v.needsReview, false); assert.equal(v.odometerM, null); assert.equal(v.diffPct, null);
  // Una lectura cargada de antes no cambia nada.
  assert.deepEqual(gps({ odometerStartKm: 1000, odometerEndKm: 900 }), v);
});
test('solo GPS: con cortes, simulado, sin recorrido o demasiado largo no reconoce o lo manda a revisar', () => {
  const codes = (v: ReturnType<typeof gps>) => v.issues.filter((i) => i.severity === 'REVISION').map((i) => i.code);
  assert.deepEqual([gps({ coverage: 0.8 }).suggestedM, codes(gps({ coverage: 0.8 }))], [null, ['COBERTURA_BAJA']]);
  assert.deepEqual([gps({ mockedPoints: 1 }).suggestedM, codes(gps({ mockedPoints: 1 }))], [null, ['UBICACION_SIMULADA']]);
  assert.deepEqual([gps({ validPoints: 0, gpsM: 0, coverage: 0 }).suggestedM, codes(gps({ validPoints: 0, gpsM: 0, coverage: 0 }))], [null, ['GPS_INSUFICIENTE']]);
  assert.deepEqual([gps({ gpsM: 0 }).suggestedM, codes(gps({ gpsM: 0 }))], [null, ['GPS_INSUFICIENTE']]);
  assert.deepEqual(codes(gps({ gpsM: 2_600_000 })), ['GPS_EXCESIVO']);
  assert.deepEqual(codes(gps({ routeM: 200_000 })), ['DESVIO_DE_RUTA']);
});
