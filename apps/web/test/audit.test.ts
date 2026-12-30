import { describe, expect, it } from 'vitest';
import { changesOf, device, sentence, summary, targetName } from '../src/lib/audit.ts';
import type { AuditRow } from '../src/lib/types.ts';

const P = '11111111-1111-4111-8111-111111111111', D = '22222222-2222-4222-8222-222222222222';
const row = (x: Partial<AuditRow>): AuditRow => ({ id: '1', at: '2026-12-29T12:00:00Z', userId: 'u', userName: 'Ana', action: 'EDITAR', entity: 'trucks', entityId: P, before: null, after: null, ip: null, ...x });
describe('auditoría', () => {
  it('se lee como una frase', () => {
    expect(sentence(row({}))).toBe('Editó camión'); expect(sentence(row({ action: 'APROBAR_VIAJE', entity: 'trips' }))).toBe('Aprobó el viaje'); expect(sentence(row({ action: 'EXPORTAR', entity: 'trips' }))).toBe('Descargó el reporte');
    expect(targetName(row({}), { [P]: 'ABC123' })).toBe('ABC123');
  });
  it('nunca muestra un identificador', () => {
    const r = row({ before: { driverId: null, plate: 'ABC123' }, after: { driverId: D, plate: 'ABC123' } });
    expect(summary(r, changesOf(r, { [D]: 'Juan' }))).toBe('Conductor: Juan');
    expect(JSON.stringify(changesOf(r, {}))).not.toContain(D);
  });
  it('dice qué cambió, y en un alta no repite todo', () => {
    const r = row({ before: { brand: 'Volvo', model: 'A', year: 2010 }, after: { brand: 'Scania', model: 'B', year: 2020 } });
    expect(summary(r, changesOf(r, {}))).toBe('Marca: Volvo → Scania · Descripción: A → B · 1 más');
    const alta = row({ action: 'CREAR', after: { brand: 'Scania' } }); expect(summary(alta, changesOf(alta, {}))).toBe('');
  });
  it('reconoce el equipo', () => {
    expect(device('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0')).toEqual({ name: 'Edge · Windows', mobile: false });
    expect(device('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toEqual({ name: 'Safari · iPhone', mobile: true });
    expect(device('okhttp/4.12')).toEqual({ name: 'App · Android', mobile: true }); expect(device(null).name).toBe('Equipo sin identificar');
  });
});
