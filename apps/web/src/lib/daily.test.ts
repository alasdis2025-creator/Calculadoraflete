import { expect, it } from 'vitest';
import { dayLabel, shiftDay, weekday } from './daily.ts';

it('pasa de día sin saltearse meses ni años', () => { expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01'); expect(shiftDay('2028-03-01', -1)).toBe('2028-02-29'); });
it('dice hoy, ayer o el día de la semana', () => { expect(dayLabel('2026-12-30', '2026-12-30')).toBe('Hoy'); expect(dayLabel('2026-12-29', '2026-12-30')).toBe('Ayer'); expect(dayLabel('2026-12-28', '2026-12-30')).toBe('Lunes'); expect(weekday('2026-12-30')).toBe('mié'); });
