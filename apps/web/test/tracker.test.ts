import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { isFinal, worthKeeping, type Fix } from '../src/lib/tracker.ts';

const fix = (o: Partial<Fix> = {}): Fix => ({ lat: -25.3, lon: -57.6, accuracyM: 8, speedMps: 0, headingDeg: null, altitudeM: null, at: 0, ...o });
const M = 1 / 111_320;

describe('qué posiciones del teléfono se guardan', () => {
  it('la primera sí, salvo que no tenga precisión', () => {
    expect(worthKeeping(null, fix())).toBe(true);
    expect(worthKeeping(null, fix({ accuracyM: 900 }))).toBe(false);
  });
  it('en marcha, una cada 5 segundos', () => {
    expect(worthKeeping(fix(), fix({ at: 3_000, lat: -25.3 + 60 * M }))).toBe(false);
    expect(worthKeeping(fix(), fix({ at: 5_000, lat: -25.3 + 60 * M }))).toBe(true);
  });
  it('quieto, una cada 45 segundos', () => {
    expect(worthKeeping(fix(), fix({ at: 20_000, lat: -25.3 + 4 * M }))).toBe(false);
    expect(worthKeeping(fix(), fix({ at: 45_000 }))).toBe(true);
  });
  it('un salto menor que el error del GPS no cuenta como movimiento', () => {
    expect(worthKeeping(fix(), fix({ at: 6_000, lat: -25.3 + 30 * M, accuracyM: 100 }))).toBe(false);
  });
});

it('solo un rechazo del servidor corta el viaje: red, sesión vencida y servidor caído se reintentan', () => {
  for (const s of [400, 403, 404, 409]) expect(isFinal(new ApiError(s, 'X', ''))).toBe(true);
  for (const s of [0, 401, 408, 429, 500, 503]) expect(isFinal(new ApiError(s, 'X', ''))).toBe(false);
  expect(isFinal(new TypeError('red'))).toBe(false);
});
