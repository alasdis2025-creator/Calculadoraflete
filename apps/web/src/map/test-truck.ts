import type { LiveTruck } from './types.ts';

/** Camión de prueba. Lo usan solo los tests. */
export const truck = (over: Partial<LiveTruck> = {}): LiveTruck => ({
  truckId: 't1', plate: 'ABC 123', providerId: 'v1', providerName: 'Proveedor', driverName: null, tripId: null, tripCode: null, originName: null,
  destinationName: null, lat: -25.3, lon: -57.6, headingDeg: 90, speedMps: 15, accuracyM: 8, batteryPct: 80, distanceM: 0, startedAt: null,
  gpsTime: '2026-12-28T12:00:00.000Z', lastContact: '2026-12-28T12:00:00.000Z', pendingCount: 0, gpsState: 'OK', linkState: 'EN_LINEA', stopped: false, ...over,
});
