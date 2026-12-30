/** Contrato del mapa con las pantallas. El mapa solo dibuja: no pide datos ni guarda estado compartido. */
import type { Ref } from 'react';
import type { GpsState, IsoTime, LinkState, PlaceKind, PointVerdict, StopKind, TrackGap, Uuid } from '@alas/core/types';

/** Qué modelo se dibuja. No interviene en las tarifas. */
export type TruckSize = 'CHICO' | 'GRANDE' | 'ABIERTO';

/** Elemento de GET /live y de /live/stream (docs/CONTRATOS.md). */
export interface LiveTruck {
  truckId: Uuid;
  plate: string;
  /** Descripción que le puso la oficina. */
  truckName?: string | null | undefined;
  /** Ciudad de su última posición, o cerca de cuál. */
  city?: string | null | undefined;
  /** Si falta, se dibuja el grande. */
  size?: TruckSize | undefined;
  providerId: Uuid;
  providerName: string;
  driverName: string | null;
  tripId: Uuid | null;
  tripCode: string | null;
  /** Está en un viaje de prueba. */
  demo?: boolean;
  originName: string | null;
  destinationName: string | null;
  destinationLat?: number | null | undefined;
  destinationLon?: number | null | undefined;
  lat: number | null;
  lon: number | null;
  headingDeg: number | null;
  speedMps: number | null;
  accuracyM: number | null;
  batteryPct: number | null;
  /** Por dónde viene, sobre las calles, hasta donde está. Falta si no hay red de calles: se dibuja en `lat`, `lon`. [lon, lat] */
  road?: [number, number][] | undefined;
  distanceM: number;
  startedAt: IsoTime | null;
  /** Hora del último punto GPS (reloj del dispositivo). */
  gpsTime: IsoTime | null;
  /** Última comunicación con el servidor. No es lo mismo que gpsTime. */
  lastContact: IsoTime | null;
  pendingCount: number;
  gpsState: GpsState;
  linkState: LinkState;
  stopped: boolean;
  /** Desde cuándo está parado. null si anda. */
  stoppedAt?: IsoTime | null | undefined;
}

export interface Place {
  id: Uuid;
  name: string;
  kind: PlaceKind;
  lat: number;
  lon: number;
  radiusM: number;
  active?: boolean;
}

/** Elemento de `points` en GET /trips/:id/track. `verdict` null = todavía sin procesar: no se dibuja como recorrido. */
export interface TrackPoint {
  id: Uuid;
  lat: number;
  lon: number;
  t: IsoTime;
  speedMps: number | null;
  accuracyM: number | null;
  verdict: PointVerdict | null;
  /** Forma de la calle desde el punto dibujado anterior; termina donde se dibuja este. [lon, lat] */
  via?: [number, number][] | undefined;
  /** Metros acumulados; null en los puntos descartados. */
  cumM: number | null;
}

export interface Track {
  points: TrackPoint[];
  gaps: TrackGap[];
}

/** Elemento de GET /live/tracks: recorrido de un viaje en curso. Cada línea termina donde hubo un hueco de señal: no se unen. */
export interface Trail {
  truckId: Uuid;
  tripId: Uuid;
  /** [lon, lat] */
  lines: [number, number][][];
}

export type PoiKind = 'COMBUSTIBLE' | 'TALLER' | 'SALUD' | 'POLICIA' | 'COMIDA';
export interface PoiPoint { kind: PoiKind; name: string; detail: string; lat: number; lon: number }

export interface Stop {
  id?: Uuid;
  lat: number;
  lon: number;
  startedAt: IsoTime;
  /** null = sigue detenido. */
  endedAt: IsoTime | null;
  durationS: number;
  kind: StopKind;
  alert?: boolean;
}

export type MapStyleId = 'estandar' | 'oscuro' | 'navegacion' | 'satelital';

export interface MapStyleOption {
  id: MapStyleId;
  label: string;
  available: boolean;
  /** Por qué no está disponible, para mostrarlo tal cual. */
  reason?: string;
}

/** Lo que la barra de la pantalla le puede pedir al mapa. No hace nada hasta que el mapa existe. */
export interface FleetMapHandle {
  zoomIn(): void;
  zoomOut(): void;
  /** Suma grados al giro actual. Positivo = horario. */
  rotate(deg: number): void;
  resetNorth(): void;
  /** Encuadra Paraguay. */
  home(durationMs?: number): void;
  /** Encuadra todos los camiones con posición; si no hay ninguno, Paraguay. */
  fitTrucks(durationMs?: number): void;
  /** Pone la cámara en ese punto, sin animar, y avisa cuando ya se ve: dónde quedó el punto en la pantalla. */
  arrive(lat: number, lon: number, zoom: number): Promise<{ x: number; y: number }>;
  flyTo(lat: number, lon: number, zoom?: number): void;
  /** Muestra entero el trayecto que falta. */
  showGuide(): void;
  /** Qué lugar hay en ese punto de la pantalla del mapa. */
  at(x: number, y: number): { lat: number; lon: number } | null;
}

/** Píxeles tapados por los paneles de la pantalla. */
export interface MapPadding { top: number; right: number; bottom: number; left: number; }

export interface MapViewState {
  /** Oeste, sur, este, norte. Con el mapa girado es la caja que contiene lo que se ve. */
  bounds: [number, number, number, number];
  bearing: number;
}

export interface FleetMapProps {
  trucks: LiveTruck[];
  selectedTruckId: string | null;
  onSelectTruck: (id: string | null) => void;
  places: Place[];
  track: Track | null;
  stops: Stop[];
  styleId: MapStyleId;
  threeD: boolean;
  /** Índice dentro de `track.points`. null = se muestra el recorrido completo, sin reproducción. */
  playbackAt: number | null;
  /** Modelo que se mueve en la reproducción. Por defecto GRANDE. */
  playbackSize?: TruckSize | undefined;
  /** Recorridos de todos los camiones en viaje. El elegido muestra `track` en lugar del suyo. */
  trails?: Trail[] | undefined;
  /** Si está definido, un clic en el mapa elige una ubicación en vez de seleccionar camiones. */
  onPickLocation?: ((lat: number, lon: number) => void) | undefined;
  /** Fichas sobre los camiones en viaje. Por defecto true. */
  tags?: boolean | undefined;
  /** Puntos útiles para el conductor. Se ven desde cerca y se ralean solos. */
  pois?: PoiPoint[] | undefined;
  onPickPoi?: ((p: Omit<PoiPoint, 'kind'> & { kind: PoiKind | 'OTRO' }) => void) | undefined;
  /** Destino buscado. */
  pin?: { lat: number; lon: number } | null | undefined;
  /** Dónde está este teléfono. */
  me?: { lat: number; lon: number } | null | undefined;
  /** Trayecto que falta. Con otra `key` se vuelve a dibujar; con la misma solo se acorta. */
  guide?: { key: string; line: [number, number][] } | null | undefined;
  padding?: MapPadding | undefined;
  /** La cámara acompaña al camión elegido. */
  follow?: boolean | undefined;
  /** Arrastrar el mapa deja de seguir. */
  onFollowEnd?: (() => void) | undefined;
  /** Avisa qué se está viendo, como mucho 10 veces por segundo. Guardalo en una referencia, no en el estado de la pantalla. */
  onView?: ((view: MapViewState) => void) | undefined;
  className?: string | undefined;
  ref?: Ref<FleetMapHandle> | undefined;
}


/** Miniatura quieta del modelo, para elegir el tamaño. */
export interface TruckPreviewProps { size: TruckSize; className?: string | undefined; }

/** Estado visual de un camión. GPS e internet son cosas distintas y se muestran por separado. */
export type TruckStatus = 'EN_MOVIMIENTO' | 'DETENIDO' | 'SIN_SENAL_GPS' | 'SIN_CONEXION';
