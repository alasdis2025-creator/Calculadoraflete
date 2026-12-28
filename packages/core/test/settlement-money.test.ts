import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLine, formatMinor, SettlementError } from '../src/settlement/index.ts';
import type { SettlementErrorCode } from '../src/settlement/index.ts';
import type { Currency, SettlementLine } from '../src/types.ts';

type Extras = SettlementLine['extras'];
const line = (recognizedM: number, pricePerKm: string, currency: Currency = 'PYG', extras: Extras = []) => computeLine({ recognizedM, pricePerKm, fixedMinor: null, currency, extras });
const fails = (code: SettlementErrorCode, fn: () => unknown) => assert.throws(fn, (e) => e instanceof SettlementError && e.code === code && e.message.length > 0);

test('importe base: valores calculados a mano', () => {
  // [metros, precio, moneda, esperado]
  const cases: [number, string, Currency, bigint][] = [
    [0, '4500', 'PYG', 0n],
    [1000, '4500', 'PYG', 4500n],
    [123456, '4500', 'PYG', 555552n],          // 123,456 × 4500
    [327400, '4850.75', 'PYG', 1588136n],      // 1.588.135,55
    [100000, '1.2345', 'USD', 12345n],         // 123,45 dólares
    [333333, '0.8900', 'USD', 29667n],         // 296,66637 dólares
    [2147483647, '9999999999.9999', 'PYG', 21474836469999785n], // 21.474.836.470.000.000 − 214,7483647 = …999.785,2516
  ];
  for (const [m, p, c, expected] of cases) assert.equal(line(m, p, c).baseMinor, expected, `${m} m × ${p} ${c}`);
});

test('redondeo mitad hacia arriba, exactamente en el borde', () => {
  assert.equal(line(1, '499.9999').baseMinor, 0n);    // 0,4999999
  assert.equal(line(1, '500').baseMinor, 1n);         // 0,5
  assert.equal(line(1, '500.0001').baseMinor, 1n);
  assert.equal(line(3, '500').baseMinor, 2n);         // 1,5
  assert.equal(line(5, '500').baseMinor, 3n);         // 2,5: el redondeo bancario daría 2
  assert.equal(line(1000, '1.005', 'USD').baseMinor, 101n); // 100,5 centavos: en coma flotante 1.005*100 = 100.49999…
  assert.equal(line(1000, '1.0049', 'USD').baseMinor, 100n);
});

test('coincide con una división larga independiente sobre dígitos decimales', () => {
  // Vía independiente: arma el producto como texto y mira el primer dígito descartado.
  let seed = 12345;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 2000; k++) {
    const m = rnd(3_000_000), whole = rnd(20000) + 1, frac = String(rnd(10000)).padStart(4, '0');
    const currency: Currency = k % 2 ? 'USD' : 'PYG';
    const drop = currency === 'PYG' ? 7 : 5;
    const digits = (BigInt(m) * BigInt(`${whole}${frac}`)).toString().padStart(drop + 1, '0');
    const expected = BigInt(digits.slice(0, -drop)) + (digits.at(-drop)! >= '5' ? 1n : 0n);
    assert.equal(line(m, `${whole}.${frac}`, currency).baseMinor, expected, `${m} × ${whole}.${frac} ${currency}`);
  }
});

test('adicionales: suman exactos y no se vuelven a redondear', () => {
  const extras: Extras = [
    { kind: 'VIATICO', amountMinor: 150000n, reason: 'Viático de un día' },
    { kind: 'PEAJE', amountMinor: 30000n, reason: 'Peaje Ypacaraí' },
    { kind: 'AJUSTE', amountMinor: -20001n, reason: 'Descuento acordado' },
  ];
  const r = line(1, '500', 'PYG', extras);
  assert.equal(r.baseMinor, 1n);
  assert.equal(r.totalMinor, 160000n);
  assert.deepEqual(r.extras, extras);
  assert.notEqual(r.extras, extras); // copia: cambiar la entrada no altera la línea
});

test('total negativo se rechaza; cero exacto se acepta', () => {
  const adj = (amountMinor: bigint): Extras => [{ kind: 'AJUSTE', amountMinor, reason: 'Descuento acordado' }];
  assert.equal(line(1000, '4500', 'PYG', adj(-4500n)).totalMinor, 0n);
  fails('TOTAL_NEGATIVO', () => line(1000, '4500', 'PYG', adj(-4501n)));
  // Lo que cuenta es el total, no el orden de los adicionales.
  assert.equal(line(1000, '4500', 'PYG', [...adj(-5000n), { kind: 'PEAJE', amountMinor: 600n, reason: 'Peaje Ypacaraí' }]).totalMinor, 100n);
});

test('entradas inválidas', () => {
  for (const m of [-1, 1.5, NaN, Infinity, 2 ** 53]) fails('KM_INVALIDO', () => line(m, '4500'));
  for (const p of ['', '0', '0.0000', '-1', '+1', '1.23456', '1,5', '1.', '.5', '1e3', ' 1', '1\n', '4.500.000', 'abc', '12345678901']) fails('PRECIO_INVALIDO', () => line(1000, p));
  fails('PRECIO_INVALIDO', () => line(1000, 4500 as unknown as string));
  fails('MONEDA_INVALIDA', () => line(1000, '1', 'EUR' as Currency));
  const extra = (e: object): Extras => [{ kind: 'PEAJE', amountMinor: 1000n, reason: 'Peaje Ypacaraí', ...e }];
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ amountMinor: -1n })));
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ amountMinor: 0n })));
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ kind: 'VIATICO', amountMinor: -1n })));
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ amountMinor: 1000 })));
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ kind: 'PROPINA' })));
  fails('ADICIONAL_INVALIDO', () => line(1000, '1', 'PYG', extra({ reason: '  ab  ' })));
});

test('formatMinor', () => {
  const cases: [bigint, Currency, string][] = [
    [1234567n, 'PYG', 'Gs. 1.234.567'], [123456n, 'USD', 'US$ 1.234,56'],
    [0n, 'PYG', 'Gs. 0'], [0n, 'USD', 'US$ 0,00'], [5n, 'USD', 'US$ 0,05'], [100n, 'USD', 'US$ 1,00'],
    [999n, 'PYG', 'Gs. 999'], [1000n, 'PYG', 'Gs. 1.000'],
    [-500n, 'PYG', 'Gs. -500'], [-5n, 'USD', 'US$ -0,05'],
    [9007199254740993n, 'PYG', 'Gs. 9.007.199.254.740.993'], // más allá de lo exacto en number
  ];
  for (const [v, c, expected] of cases) assert.equal(formatMinor(v, c), expected);
  fails('MONEDA_INVALIDA', () => formatMinor(1n, 'EUR' as Currency));
});

test('precio fijo: no depende de los km y suma los adicionales', () => {
  const fixed = (recognizedM: number | null, fixedMinor: bigint | string, extras: Extras = []) => computeLine({ recognizedM, pricePerKm: null, fixedMinor, currency: 'PYG', extras });
  assert.equal(fixed(null, '600000').totalMinor, 600000n);
  assert.equal(fixed(123456, 600000n).totalMinor, 600000n);
  assert.equal(fixed(null, '600000', [{ kind: 'PEAJE', amountMinor: 30000n, reason: 'Peaje ida' }]).totalMinor, 630000n);
  for (const bad of ['0', '-5', '1.5', '', '1'.repeat(16), 0n]) fails('PRECIO_INVALIDO', () => fixed(null, bad));
});
test('una tarifa sin precio, con los dos, o por km sin km reconocidos, no calcula', () => {
  const base = { currency: 'PYG' as const, extras: [] };
  fails('PRECIO_INVALIDO', () => computeLine({ ...base, recognizedM: 1, pricePerKm: null, fixedMinor: null }));
  fails('PRECIO_INVALIDO', () => computeLine({ ...base, recognizedM: 1, pricePerKm: '1', fixedMinor: 1n }));
  fails('KM_INVALIDO', () => computeLine({ ...base, recognizedM: null, pricePerKm: '1', fixedMinor: null }));
});
