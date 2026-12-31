import { describe, expect, it } from 'vitest';
import { mapLink, tell, worthTelling } from '../src/lib/activity.ts';
import { sentence } from '../src/lib/audit.ts';
import { amounts, span, sumOf } from '../src/lib/report.ts';
import type { ActivityRow, AuditRow, TripReportRow } from '../src/lib/types.ts';

const trip = (o: Partial<TripReportRow>) => ({ gpsM: 0, recognizedM: null, price: null, ...o }) as TripReportRow;
const cost = (totalMinor: string, currency: 'PYG' | 'USD' = 'PYG') => ({ totalMinor, currency }) as TripReportRow['price'];
const act = (sub: string) => ({ kind: 'INFORME', sub, detail: 'RP-000001 · 2 viajes · Ana', lat: null, lon: null }) as ActivityRow;
describe('reportes', () => {
  it('suma lo elegido sin mezclar monedas ni inventar precios', () => {
    const s = sumOf([trip({ recognizedM: 1000, gpsM: 900, price: cost('5000') }), trip({ gpsM: 500, price: cost('250', 'USD') }), trip({ gpsM: 100 })]);
    expect(s).toEqual({ distanceM: 1600, unpriced: 1, amountMinor: { PYG: '5000', USD: '250' } }); expect(amounts(s.amountMinor)).toMatch(/5\.000 \+ .*2,50/); expect(amounts({ PYG: '0', USD: '0' })).toBe('');
  });
  it('un solo día no se escribe dos veces', () => { expect(span('2026-12-30', '2026-12-30')).toBe('30/12/2026'); expect(span('2026-12-01', '2026-12-31')).toBe('01/12/2026 al 31/12/2026'); });
  it('avisa lo del proveedor, y lo de la oficina solo queda en la actividad', () => {
    expect(['NUEVO', 'REPETIDO', 'DESCARGA'].map((s) => tell(act(s), 0).title)).toEqual(['Sacó un reporte', 'Volvió a sacar un reporte', 'Volvió a descargar un reporte']);
    expect(tell(act('OFICINA_REPETIDO'), 0).title).toBe('Volvió a sacar un reporte'); expect(worthTelling(act('REPETIDO'))).toBe(true); expect(worthTelling(act('OFICINA_NUEVO'))).toBe(false);
    expect(mapLink(act('NUEVO'), '')).toBe('/reportes?ver=hechos'); expect(sentence({ action: 'EXPORTAR', entity: 'trip_reports' } as AuditRow)).toBe('Sacó un reporte');
  });
});
