import { describe, expect, it } from 'vitest';
import { nearestTrucks, zoomFor } from '../src/lib/geo.ts';
import { providerRows } from '../src/lib/providers.ts';
import type { LiveTruck, Provider } from '../src/lib/types.ts';
import { poiFeatures } from '../src/map/pois.ts';

const truck = (truckId: string, lat: number | null, lon: number | null) => ({ truckId, plate: truckId, lat, lon }) as LiveTruck;

describe('explorador del mapa', () => {
  it('los más cercanos van primero y los que no tienen posición no cuentan', () => {
    const near = nearestTrucks([truck('lejos', -27.3, -55.9), truck('sin', null, null), truck('cerca', -25.3, -57.5)], { lat: -25.28, lon: -57.6 });
    expect(near.map((n) => n.truck.truckId)).toEqual(['cerca', 'lejos']);
    expect(near[0]!.meters).toBeGreaterThan(9_000);
    expect(near[0]!.meters).toBeLessThan(11_500);
  });
  it('una ciudad se mira de más lejos que una estación de servicio', () => { expect(zoomFor('CIUDAD')).toBeLessThan(zoomFor('COMBUSTIBLE')); });
  it('los puntos van como [lon, lat] con su ícono', () => {
    const [f] = poiFeatures([{ kind: 'TALLER', name: 'X', detail: '', lat: -25, lon: -57 }]).features;
    expect(f!.geometry.coordinates).toEqual([-57, -25]);
    expect(f!.properties.icon).toBe('alas-poi-TALLER');
  });
});

describe('panel de proveedores y ficha', () => {
  const p = (id: string, active: boolean) => ({ id, legalName: id, active }) as Provider;
  const t = (providerId: string, tripId: string | null, distanceM = 0) => ({ providerId, tripId, distanceM }) as LiveTruck;
  it('en uso, activos e inactivos; un viaje en curso manda aunque lo hayan dado de baja', () => {
    const rows = providerRows([p('A', true), p('B', true), p('C', false), p('D', false)], [t('A', 'v1', 5000), t('A', null, 900), t('B', null), t('D', 'v2')]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.use]))).toEqual({ A: 'EN_USO', B: 'DISPONIBLE', C: 'INACTIVO', D: 'EN_USO' });
    expect(rows.find((r) => r.id === 'A')).toMatchObject({ total: 2, active: 1, distanceM: 5000 });
  });
});
