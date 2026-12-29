import { stageOf } from '../src/shell/Departures.tsx';
import { countdown } from '../src/lib/format.ts';
import { describe, expect, it } from 'vitest';
import * as f from '../src/lib/format.ts';

describe('importes y números', () => {
  it('escribe guaraníes y dólares', () => {
    expect(f.money('1234567', 'PYG')).toBe('Gs. 1.234.567');
    expect(f.money('123456', 'USD')).toBe('US$ 1.234,56');
    expect(f.money('0', 'PYG')).toBe('Gs. 0');
  });
  it('un dato que falta es una raya, nunca 0', () => {
    for (const s of [f.money(null, 'PYG'), f.km(null), f.kmFromKm(null), f.int(undefined), f.speed(null), f.duration(null), f.dateTime(null), f.price(null, 'PYG'), f.ago(null, 0), f.pct(Number.NaN)]) expect(s).toBe('—');
  });
  it('separa miles también con cuatro cifras', () => { expect(f.int(1234)).toBe('1.234'); expect(f.km(1_234_500)).toBe('1.234,5 km'); });
  it('muestra el precio por km sin perder decimales', () => {
    expect(f.price('3500.0000', 'PYG')).toBe('Gs. 3.500');
    expect(f.price('3500.2500', 'PYG')).toBe('Gs. 3.500,25');
    expect(f.price('1234.5000', 'USD')).toBe('US$ 1.234,50');
    expect(f.price('0.7500', 'USD')).toBe('US$ 0,75');
  });
  it('lee números escritos en español y rechaza los ambiguos', () => {
    expect(f.parseDecimal('3.500')).toBe('3500');
    expect(f.parseDecimal('1.234.567,5')).toBe('1234567.5');
    expect(f.parseDecimal(' 128,45 ')).toBe('128.45');
    expect(f.parseDecimal('-500')).toBe('-500');
    for (const s of ['3.5', '1,234.5', '1.23.456', '', 'abc', '12,', '--1']) expect(f.parseDecimal(s), s).toBeNull();
  });
  it('vuelve a escribir el número igual para editarlo', () => { expect(f.toInput('3500.2500')).toBe('3500,25'); expect(f.toInput(100)).toBe('100'); expect(f.toInput('10.0')).toBe('10'); expect(f.toInput(null)).toBe(''); });
  it('pasa importes a unidad mínima sin usar decimales flotantes', () => {
    expect(f.parseMinor('150.000', 'PYG')).toBe('150000');
    expect(f.parseMinor('-150.000', 'PYG')).toBe('-150000');
    expect(f.parseMinor('10,5', 'USD')).toBe('1050');
    expect(f.parseMinor('0', 'PYG')).toBe('0');
    expect(f.parseMinor('10,5', 'PYG')).toBeNull();
    expect(f.parseMinor('10,555', 'USD')).toBeNull();
    expect(f.parseMinor('9007199254740993', 'PYG')).toBe('9007199254740993');
  });
});

describe('fechas en America/Asuncion', () => {
  it('muestra la hora de Paraguay', () => { expect(f.dateTime('2026-12-28T17:30:00Z')).toBe('28/12/2026 14:30'); expect(f.timeS('2026-12-28T03:00:05Z')).toBe('00:00:05'); });
  it('usa UTC-3 también en invierno (sin cambio de hora desde 2024)', () => { expect(f.dateTime('2026-07-01T12:00:00Z')).toBe('01/07/2026 09:00'); });
  it('el día es el de Paraguay y no el de UTC', () => { expect(f.dayPy('2026-12-29T02:59:59Z')).toBe('2026-12-28'); expect(f.dayPy('2026-12-29T03:00:00Z')).toBe('2026-12-29'); expect(f.dayPy('')).toBe(''); });
  it('una fecha sin hora no se corre de día', () => { expect(f.date('2026-12-01')).toBe('01/12/2026'); });
  it('convierte lo que se escribe en el formulario a UTC', () => { expect(f.localToIso('2026-12-28T08:00')).toBe('2026-12-28T11:00:00.000Z'); expect(f.localToIso('2026-07-01T23:30')).toBe('2026-07-02T02:30:00.000Z'); expect(f.localToIso('')).toBeNull(); });
  it('meses', () => { expect(f.monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' }); expect(f.addMonths('2026-01', -1)).toBe('2025-12'); expect(f.addMonths('2026-12', 1)).toBe('2027-01'); expect(f.monthName('2026-12')).toBe('Diciembre de 2026'); });
  it('duración y antigüedad', () => { expect(f.duration(45)).toBe('45 s'); expect(f.duration(3900)).toBe('1 h 05 min'); const t = Date.parse('2026-12-28T12:00:00Z'); expect(f.ago('2026-12-28T11:59:48Z', t)).toBe('hace 12 s'); expect(f.ago('2026-12-28T12:00:03Z', t)).toBe('hace 0 s'); expect(f.ago('2026-12-27T11:00:00Z', t)).toBe('hace 1 día'); });
});

describe('cuenta regresiva', () => {
  it('días, horas, segundos y atraso', () => {
    const M = 60_000;
    expect([1500 * M, 125 * M, 24 * M + 9_500, 900, 0, -30_000, -5 * M].map(countdown)).toEqual(['1 d 1 h', '2 h 05 min', '24:09', '00:00', 'Ahora', 'Ahora', '5 min tarde']);
  });
  it('avisa lo que corresponde según lo que falta', () => {
    const M = 60_000;
    expect([[60 * M, true], [60 * M, false], [30 * M, false], [0, false], [-14 * M, false], [-15 * M, true]].map(([a, b]) => stageOf(a as number, b as boolean))).toEqual(['nuevo', null, 'pronto', 'ya', 'ya', null]);
  });
});
