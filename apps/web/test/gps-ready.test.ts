import { describe, expect, it } from 'vitest';
import { fromError, fromFix, gpsHelp } from '../src/lib/gps-ready.ts';

const fix = (accuracyM: number | null) => ({ lat: -25.3, lon: -57.6, accuracyM, speedMps: null, headingDeg: null, altitudeM: null, at: 0 });
describe('GPS antes de iniciar el viaje', () => {
  it('apagado o sin permiso no deja salir', () => { expect(fromError(1).need).toBe('PERMISO'); expect(fromError(2).need).toBe('APAGADO'); });
  it('sin señal a tiempo es otra cosa: se puede reintentar o salir', () => { expect(fromError(3).need).toBe('SENAL'); expect(fromFix(fix(500)).need).toBe('SENAL'); });
  it('la ubicación aproximada no alcanza', () => { expect(fromFix(fix(2000)).need).toBe('PRECISA'); });
  it('con buena ubicación sale', () => { expect(fromFix(fix(12)).fix).toBeTruthy(); expect(fromFix(fix(null)).need).toBeNull(); });
  it('explica dónde tocar según el teléfono', () => { expect(gpsHelp('APAGADO', 'Mozilla (iPhone; CPU)').how).toContain('Privacidad'); expect(gpsHelp('APAGADO', 'Android').how).toContain('Deslizá'); });
});
