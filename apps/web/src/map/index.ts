export { dropMap, warmMap } from './warm.ts';
export { FleetMap } from './FleetMap.tsx';
// Fuera de una pantalla que ya cargó el mapa, importalo de './MiniMap.tsx': este índice arrastra MapLibre.
export { MiniMap } from './MiniMap.tsx';
// Para un selector sin mapa, importalo de './TruckPreview.tsx'.
export { TruckPreview } from './TruckPreview.tsx';
export { MAP_STYLES } from './styles.ts';
export { TRUCK_STATUS, truckStatus } from './truck-status.ts';
export type {
  FleetMapHandle, FleetMapProps, LiveTruck, MapPadding, MapStyleId, MapStyleOption, MapViewState, MiniMapProps, Place, Stop, Track, TrackPoint, Trail, PoiKind, PoiPoint,
  TruckPreviewProps, TruckSize, TruckStatus,
} from './types.ts';
