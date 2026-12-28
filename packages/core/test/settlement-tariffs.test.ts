import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTariff, SettlementError } from '../src/settlement/index.ts';
import type { Tariff, TariffLevel, TariffQuery } from '../src/types.ts';

const q: TariffQuery = { truckId: 'T1', providerId: 'P1', vehicleType: 'TRACTO', routeId: 'R1', date: '2026-06-15' };
const tariff = (id: string, o: Partial<Tariff> = {}): Tariff => ({
  id, truckId: null, providerId: null, vehicleType: null, routeId: null, pricePerKm: '4500', fixedMinor: null, currency: 'PYG', validFrom: '2026-01-01', validTo: null, active: true, ...o,
});
const NONE = { error: 'SIN_TARIFA', candidates: [] };

// De mayor a menor prioridad.
const byLevel: [TariffLevel, Tariff][] = [
  ['CAMION', tariff('camion', { truckId: 'T1' })],
  ['PROVEEDOR_RUTA', tariff('prov-ruta', { providerId: 'P1', routeId: 'R1' })],
  ['PROVEEDOR_TIPO', tariff('prov-tipo', { providerId: 'P1', vehicleType: 'TRACTO' })],
  ['PROVEEDOR', tariff('prov', { providerId: 'P1' })],
  ['RUTA', tariff('ruta', { routeId: 'R1' })],
  ['TIPO', tariff('tipo', { vehicleType: 'TRACTO' })],
  ['GENERAL', tariff('general')],
];

test('cada nivel gana sobre todos los que le siguen, sin importar el orden de la lista', () => {
  byLevel.forEach(([level, expected], i) => {
    const rest = byLevel.slice(i).map(([, t]) => t);
    assert.deepEqual(resolveTariff(q, rest), { tariff: expected, level });
    assert.deepEqual(resolveTariff(q, rest.reverse()), { tariff: expected, level });
  });
});

test('dos vigentes en el mismo nivel: ambigua en todos los niveles, con candidatos ordenados', () => {
  byLevel.forEach(([, t], i) => {
    const twin = { ...t, id: `a-${t.id}`, currency: 'USD' as const };
    const lower = byLevel.slice(i + 1).map(([, x]) => x);
    assert.deepEqual(resolveTariff(q, [t, twin, ...lower]), { error: 'TARIFA_AMBIGUA', candidates: [twin.id, t.id] });
  });
});

test('un empate en un nivel inferior no molesta si hay una tarifa más prioritaria', () => {
  const r = resolveTariff(q, [tariff('g1'), tariff('g2'), tariff('prov', { providerId: 'P1' })]);
  assert.ok('tariff' in r && r.tariff.id === 'prov');
});

test('vigencia inclusive en ambos extremos', () => {
  const t = tariff('v', { validFrom: '2026-06-10', validTo: '2026-06-20' });
  const on = (date: string) => 'tariff' in resolveTariff({ ...q, date }, [t]);
  assert.deepEqual(['2026-06-09', '2026-06-10', '2026-06-15', '2026-06-20', '2026-06-21'].map(on), [false, true, true, true, false]);
  assert.ok('tariff' in resolveTariff({ ...q, date: '2026-06-10' }, [tariff('un-dia', { validFrom: '2026-06-10', validTo: '2026-06-10' })]));
});

test('cambio de tarifa: cerrar un día y abrir al siguiente no se pisa; cerrar y abrir el mismo día es ambiguo', () => {
  const old = tariff('vieja', { validTo: '2026-06-14' }), next = tariff('nueva', { validFrom: '2026-06-15' });
  const id = (date: string) => { const r = resolveTariff({ ...q, date }, [old, next]); return 'tariff' in r ? r.tariff.id : r.error; };
  assert.equal(id('2026-06-14'), 'vieja');
  assert.equal(id('2026-06-15'), 'nueva');
  assert.deepEqual(resolveTariff(q, [{ ...old, validTo: '2026-06-15' }, next]), { error: 'TARIFA_AMBIGUA', candidates: ['nueva', 'vieja'] });
});

test('las inactivas no cuentan ni para aplicar ni para empatar', () => {
  assert.deepEqual(resolveTariff(q, [tariff('x', { active: false })]), NONE);
  assert.ok('tariff' in resolveTariff(q, [tariff('x', { active: false }), tariff('y')]));
});

test('con varios campos cargados tienen que coincidir todos', () => {
  const others: Partial<Tariff>[] = [
    { truckId: 'T2' }, { providerId: 'P2' }, { vehicleType: 'FURGON' }, { routeId: 'R2' },
    { providerId: 'P1', routeId: 'R2' }, { providerId: 'P2', routeId: 'R1' },
    { providerId: 'P1', vehicleType: 'FURGON' }, { providerId: 'P2', vehicleType: 'TRACTO' },
    { truckId: 'T1', providerId: 'P2' }, { providerId: 'P1', routeId: 'R1', vehicleType: 'FURGON' },
  ];
  for (const o of others) assert.deepEqual(resolveTariff(q, [tariff('x', o)]), NONE, JSON.stringify(o));
});

test('viaje sin ruta: las tarifas por ruta no aplican', () => {
  const r = resolveTariff({ ...q, routeId: null }, [byLevel[1]![1], byLevel[4]![1], tariff('g')]);
  assert.ok('tariff' in r && r.level === 'GENERAL');
});

test('sin tarifas, y fechas mal formadas', () => {
  assert.deepEqual(resolveTariff(q, []), NONE);
  const bad = (fn: () => unknown) => assert.throws(fn, (e) => e instanceof SettlementError && e.code === 'FECHA_INVALIDA');
  for (const date of ['2026-6-15', '15/06/2026', '2026-06-15T03:00:00Z', '2026-13-01', '2026-00-10', '2026-02-29', '2026-04-31', '']) bad(() => resolveTariff({ ...q, date }, []));
  assert.deepEqual(resolveTariff({ ...q, date: '2028-02-29' }, []), NONE);
  // Un driver de base que devuelva Date en vez de texto no debe compararse en silencio.
  bad(() => resolveTariff(q, [tariff('x', { validFrom: new Date(0) as unknown as string })]));
});
