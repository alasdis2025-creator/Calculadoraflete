import { haversineM } from '@alas/core/gps';

/** El lugar de ALAS donde está parado, si está en alguno: de ahí sale el viaje sin tener que elegirlo. */
export function placeAt<P extends { lat: number; lon: number; radiusM: number }>(places: readonly P[], at: { lat: number; lon: number } | null): P | null {
  if (!at) return null;
  return places.map((p) => ({ p, out: haversineM(at, p) - p.radiusM })).filter((x) => x.out <= 0).sort((a, b) => a.out - b.out)[0]?.p ?? null;
}
