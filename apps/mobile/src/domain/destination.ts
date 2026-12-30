import { mapTarget } from '@alas/core/links';
import type { MapTarget } from '@alas/core/links';
import type { TripDestination } from '@alas/core/types';

interface Place { id: string; lat: number; lon: number }
interface Known { id: string; destinationLat?: number | null; destinationLon?: number | null }
/** Destino del viaje para abrirlo en un mapa, con lo último descargado: sirve sin señal. `payload` es el inicio guardado del viaje. */
export function destinationOf(trip: { id: string; destination: string | null; payload: string }, boot: { places: Place[]; plannedTrips: Known[]; activeTrip: Known | null } | null, /** El que se eligió ya en viaje: manda sobre el de la salida. */ moved: TripDestination | null = null): MapTarget | null {
  if (moved) { const p = moved.placeId ? boot?.places.find((x) => x.id === moved.placeId) : undefined; return mapTarget(p?.lat ?? moved.lat, p?.lon ?? moved.lon, trip.destination); }
  const start = JSON.parse(trip.payload || '{}') as { destinationPlaceId?: string | null; plannedTripId?: string | null; destinationLat?: number | null; destinationLon?: number | null };
  const place = start.destinationPlaceId ? boot?.places.find((p) => p.id === start.destinationPlaceId) : undefined;
  if (place) return mapTarget(place.lat, place.lon, trip.destination);
  if (start.destinationLat != null && start.destinationLon != null) return mapTarget(start.destinationLat, start.destinationLon, trip.destination);
  // Un viaje programado trae su destino desde la oficina; uno retomado en otro teléfono, desde el servidor.
  const known = boot?.activeTrip?.id === trip.id ? boot.activeTrip : start.plannedTripId ? boot?.plannedTrips.find((t) => t.id === start.plannedTripId) : undefined;
  return mapTarget(known?.destinationLat, known?.destinationLon, trip.destination);
}
