import { periodRange } from '../src/lib/report.ts';
import { describe, expect, it } from 'vitest';
import type { Tariff, TripStatus } from '@alas/core/types';
import { resolveTariff } from '@alas/core/settlement';
import { actionLabel, diffFields, fieldLabel, readableChanges, showValue } from '../src/lib/diff.ts';
import { estimateTrip } from '../src/lib/estimate.ts';
import { buildBody, parsePoint, toValues, validate, type FieldDef } from '../src/lib/form.ts';
import { groups, paramShow, paramText, parseParam } from '../src/lib/params.ts';
import { can, canApproveSettlement, homeFor, tripAllows } from '../src/lib/perms.ts';
import { buildTimeline, positionAt, timeAt } from '../src/lib/playback.ts';
import { LEVELS, levelOf, NEEDS, validity } from '../src/lib/tariffs.ts';
import type { TrackPoint, TripDetail } from '../src/lib/types.ts';

describe('permisos', () => {
  it('cada rol ve lo que dice el contrato', () => {
    expect([can('OPERADOR', 'settlements.view'), can('OPERADOR', 'trips.approve'), can('OPERADOR', 'trips.void')]).toEqual([false, false, true]);
    expect([can('FINANZAS', 'live.view'), can('FINANZAS', 'trips.track'), can('FINANZAS', 'settlements.pay'), can('FINANZAS', 'settlements.approve'), can('FINANZAS', 'trips.extras')]).toEqual([false, false, true, false, true]);
    expect((['ADMIN', 'OPERADOR', 'FINANZAS', 'CONDUCTOR'] as const).filter((x) => can(x, 'prices.view'))).toEqual(['ADMIN']);
    expect(can('CONDUCTOR', 'trips.view')).toBe(false); expect(can(null, 'trips.view')).toBe(false);
  });
  it('cada rol arranca en una pantalla que puede ver', () => { expect(homeFor('ADMIN')).toBe('/'); expect(homeFor('OPERADOR')).toBe('/'); expect(homeFor('FINANZAS')).toBe('/reportes'); });
  it('las acciones dependen del estado del viaje', () => {
    const t = (status: TripStatus, recognizedM: number | null = 1000) => ({ status, recognizedM });
    expect(tripAllows.approve(t('FINALIZADO'))).toBe(true); expect(tripAllows.approve(t('EN_REVISION', null))).toBe(false); expect(tripAllows.approve(t('EN_REVISION', null), true)).toBe(true); expect(tripAllows.approve(t('EN_CURSO', null), true)).toBe(false);
    for (const s of ['PROGRAMADO', 'EN_CURSO', 'APROBADO', 'LIQUIDADO', 'ANULADO'] as const) { expect(tripAllows.approve(t(s)), s).toBe(false); expect(tripAllows.adjust(t(s)), s).toBe(false); }
    expect(tripAllows.void(t('APROBADO'))).toBe(true); expect(tripAllows.void(t('LIQUIDADO'))).toBe(false); expect(tripAllows.extras(t('PROGRAMADO'))).toBe(false);
  });
  it('quien crea la liquidación no la aprueba', () => {
    const s = { status: 'BORRADOR', createdBy: 'u1' };
    expect(canApproveSettlement({ id: 'u1', role: 'ADMIN' }, s)).toBe(false); expect(canApproveSettlement({ id: 'u2', role: 'ADMIN' }, s)).toBe(true); expect(canApproveSettlement({ id: 'u2', role: 'FINANZAS' }, s)).toBe(false); expect(canApproveSettlement({ id: 'u2', role: 'ADMIN' }, { ...s, status: 'APROBADA' })).toBe(false);
  });
});

const tariff = (x: Partial<Tariff>): Tariff => ({ id: 'x', truckId: null, providerId: null, vehicleType: null, routeId: null, pricePerKm: '1000', fixedMinor: null, currency: 'PYG', validFrom: '2026-01-01', validTo: null, active: true, ...x });
describe('tarifas e importe', () => {
  it('el orden que se muestra es el mismo que usa el cálculo', () => {
    const value = { truckId: 't', providerId: 'p', vehicleType: 'TRACTO', routeId: 'r' } as const;
    const all = LEVELS.map((l) => tariff({ id: l, ...Object.fromEntries(NEEDS[l].map((k) => [k, value[k]])) }));
    all.forEach((t, i) => expect(levelOf(t)).toBe(LEVELS[i]));
    for (let i = 0; i < all.length; i++) { const r = resolveTariff({ ...value, date: '2026-12-01' }, all.slice(i)); expect('level' in r && r.level).toBe(LEVELS[i]); }
  });
  it('vigencia con las dos puntas incluidas', () => { const t = { validFrom: '2026-12-01', validTo: '2026-12-28', active: true }; expect(validity(t, '2026-12-28')).toBe('VIGENTE'); expect(validity(t, '2026-12-29')).toBe('CERRADA'); expect(validity(t, '2026-11-30')).toBe('FUTURA'); });
  const trip = { recognizedM: 128_500, startedAt: '2026-12-29T01:00:00Z', truckId: 't', providerId: 'p', vehicleType: 'TRACTO', routeId: null, extras: [{ id: 'e', kind: 'PEAJE', amountMinor: '15000', currency: 'PYG', reason: 'Peaje Ypacaraí', createdAt: '' }] } as unknown as TripDetail;
  it('estima con la tarifa del día de salida en Paraguay', () => {
    const r = estimateTrip(trip, [tariff({ id: 'a', validTo: '2026-12-28', pricePerKm: '3500' }), tariff({ id: 'b', validFrom: '2026-12-29', pricePerKm: '9999' })]);
    expect(r.ok && r.line.totalMinor).toBe(464_750n);
  });
  it('dice por qué no se puede calcular', () => { expect(estimateTrip(trip, []).ok).toBe(false); expect(estimateTrip({ ...trip, recognizedM: null }, [tariff({})])).toMatchObject({ ok: false, message: 'Sin km reconocidos.' }); expect(estimateTrip(trip, [tariff({ id: 'a' }), tariff({ id: 'b' })])).toMatchObject({ ok: false }); });
  it('a precio fijo no depende de los km', () => { const r = estimateTrip({ ...trip, recognizedM: null, extras: [] }, [tariff({ pricePerKm: null, fixedMinor: '600000' })]); expect(r.ok && r.line.totalMinor).toBe(600000n); });
  it('avisa si hay adicionales en otra moneda', () => { const r = estimateTrip(trip, [tariff({ currency: 'USD', pricePerKm: '1' })]); expect(r.ok && r.otherCurrency).toBe(true); });
});

describe('reproducción', () => {
  const p = (s: number, verdict: TrackPoint['verdict'] = 'OK') => ({ id: String(s), t: new Date(s * 1000).toISOString(), verdict }) as TrackPoint;
  const points = [p(0), p(10), p(15, 'SALTO_IMPOSIBLE'), p(20), p(3620), p(3630)], tl = buildTimeline(points);
  it('saltea puntos descartados y acorta los huecos', () => { expect(tl.idx).toEqual([0, 1, 3, 4, 5]); expect(tl.at).toEqual([0, 10, 20, 140, 150]); expect(tl.total).toBe(150); });
  it('ubica el punto de cada momento', () => { expect([0, 9, 10, 139, 140, 999].map((t) => positionAt(tl, t))).toEqual([0, 0, 1, 2, 3, 4]); expect(positionAt(buildTimeline([]), 5)).toBe(0); });
  it('salta a la hora de una parada', () => { expect(timeAt(tl, points, new Date(20_000).toISOString())).toBe(20); expect(timeAt(tl, points, new Date(9e9).toISOString())).toBe(150); });
});

describe('formularios', () => {
  const fields: FieldDef[] = [{ key: 'name', label: '', type: 'text', required: true }, { key: 'km', label: '', type: 'number' }, { key: 'point', label: '', type: 'point' }, { key: 'active', label: '', type: 'bool', only: 'edit' }, { key: 'password', label: '', type: 'password' }];
  it('al crear manda lo cargado', () => { expect(buildBody(fields, { name: ' Depósito ', km: '1.200,5', point: '-25.2867, -57.647', password: '' }, null)).toEqual({ name: 'Depósito', km: 1200.5, lat: -25.2867, lon: -57.647 }); });
  it('al editar manda solo lo que cambió, y vacío borra', () => { const row = { id: '1', name: 'A', km: 5.5, lat: -25, lon: -57, active: true }, v = toValues(fields, row); expect(buildBody(fields, v, row)).toEqual({}); expect(buildBody(fields, { ...v, km: '', active: false }, row)).toEqual({ km: null, active: false }); });
  it('marca lo que falta o no se entiende', () => { expect(Object.keys(validate(fields, { name: '', km: '3.5', point: 'acá', password: '' }, null))).toEqual(['name', 'km', 'point']); });
  it('lee coordenadas copiadas de un mapa', () => { expect(parsePoint('-25.2867, -57.6470')).toEqual({ lat: -25.2867, lon: -57.647 }); expect(parsePoint('-95.1, 10')).toBeNull(); expect(parsePoint('')).toBeNull(); });
});

describe('parámetros y auditoría', () => {
  const [g] = groups({ tracking: { minStopS: 180, nuevoValorM: 7 } });
  it('muestra minutos y porcentajes, guarda la unidad del sistema', () => {
    const stop = g!.fields[0]!; expect(paramText(stop, 180)).toBe('3'); expect(parseParam(stop, '2,5')).toEqual({ value: 150 });
    const cov = groups({ validation: { minCoverage: 0.9 } })[0]!.fields[0]!; expect(paramText(cov, 0.9)).toBe('90'); expect(parseParam(cov, '85')).toEqual({ value: 0.85 }); expect('error' in parseParam(cov, '101')).toBe(true);
  });
  it('solo GPS: las tolerancias del odómetro no se muestran, y el interruptor dice sí o no', () => {
    const of = (useOdometer: boolean) => groups({ validation: { maxDiffPct: 5, maxDiffKm: 10, minCoverage: 0.9, useOdometer } })[0]!.fields;
    expect([of(false).map((f) => f.key), of(true).length]).toEqual([['useOdometer', 'minCoverage'], 4]);
    expect([paramText(of(false)[0]!, false), parseParam(of(false)[0]!, 'Sí'), parseParam(of(false)[0]!, 'No')]).toEqual(['No', { value: true }, { value: false }]);
  });
  it('no esconde un parámetro que todavía no conoce', () => { expect(g!.fields.map((f) => f.key)).toEqual(['minStopS', 'nuevoValorM']); });
  it('vacío solo donde se permite', () => { const days = groups({ retention: { gpsDays: null } })[0]!.fields[0]!; expect(parseParam(days, '')).toEqual({ value: null }); expect('error' in parseParam(days, '10')).toBe(true); expect('error' in parseParam(g!.fields[0]!, '')).toBe(true); });
  it('la auditoría se lee en español y sin datos internos', () => {
    const after = { id: 'x', reasons: [], skipped: [], providerId: 'p', providerName: 'Norte', routeId: null, currency: 'PYG', totalMinor: '3667200', recognizedM: 314000 };
    expect(readableChanges(null, after).map((c) => [fieldLabel(c.key), showValue(c.to, c.key, after)])).toEqual([['Proveedor', 'Norte'], ['Moneda', 'Guaraníes'], ['Total', 'Gs. 3.667.200'], ['Km reconocidos', '314 km']]);
    expect(readableChanges({ driverId: 'a' }, { driverId: null })).toHaveLength(1);
    expect(showValue('BORRADOR', 'status')).toBe('Falta aprobar'); expect(showValue('100', 'totalMinor', {})).toContain('centavos'); expect(actionLabel('CREAR_LIQUIDACION')).toBe('Creó el pago'); expect(paramShow('tracking', 'minStopS', 180)).toEqual({ label: 'Parada desde', value: '3 minutos' });
  });
  it('lista solo lo que cambió', () => { expect(diffFields({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, d: 'x' }).map((c) => [c.key, c.from, c.to, c.had])).toEqual([['b', 2, 5, true], ['d', undefined, 'x', false]]); expect(diffFields(null, { active: true })).toHaveLength(1); expect(showValue(true)).toBe('Sí'); expect(showValue('2026-12-28T15:00:00Z')).toBe('28/12/2026 12:00'); });
});

describe('fechas de los reportes', () => {
  it('se cuentan en días de Paraguay', () => {
    // 1/3/2026 a la 1:30 UTC todavía es 28/2 en Paraguay.
    const now = Date.parse('2026-03-01T01:30:00Z');
    expect(periodRange('hoy', now)).toEqual({ from: '2026-02-28', to: '2026-02-28' });
    expect(periodRange('semana', now)).toEqual({ from: '2026-02-22', to: '2026-02-28' });
    expect(periodRange('mes', now)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('anterior', now)).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(periodRange('todo', now)).toEqual({ from: '', to: '' });
  });
});
