import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Camera, GeoJSONSource, Images, Layer, Map } from '@maplibre/maplibre-react-native';
import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native';
import type { GuideView } from '../domain/follower.ts';
import { MAP_TRUCKS, mapTruck, TURNS } from './art.ts';
import type { TruckSize } from './art.ts';
import { GuideLine } from './guide.tsx';
import { useMapStyle } from './map-style.ts';
import { useStill } from './motion.tsx';
import { along, rest } from '../domain/along.ts';

export interface Spot { lat: number; lon: number; /** null: parado, o el teléfono no lo sabe. */ heading: number | null; /** Cambia con cada posición. */ key: number; /** Esquinas por donde llegó, si se conoce la calle. */ via?: [number, number][] | undefined }
const PARAGUAY = { center: [-57.6, -23.6] as [number, number], zoom: 5.4 };
const NEAR = { zoom: 15.6, pitch: 42, bearing: 0 }, DRIVE = { zoom: 16.6, pitch: 52 };
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
const point = (p: { lat: number; lon: number }): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
/** Por el lado corto: de 350° a 10° son 20, no 340. */
const turned = (from: number, to: number, k: number) => from + ((((to - from) % 360) + 540) % 360 - 180) * k;

/**
 * Cuánto dura el paso hasta la posición nueva: lo que tardó en llegar. Así el camión va parejo entre una y otra, sin adelantarse nunca a la última recibida.
 */
function useStep(at: Spot | null): number {
  const last = useRef({ key: -1, t: 0, ms: 0 });
  if (at && last.current.key !== at.key) { const now = Date.now(), gap = now - last.current.t; last.current = { key: at.key, t: now, ms: last.current.t ? Math.max(700, Math.min(5000, gap)) : 0 }; }
  return last.current.ms;
}

/** Hacia dónde mira el mapa, y cuánto tarda en girar hasta ahí. */
interface Bearing { to: number; ms: number }
/** El giro que el mapa ya hizo: con el del final, al doblar el camión se vería un momento de costado. */
function useTurned(b: Bearing): () => number {
  const r = useRef({ b, from: b.to, t0: 0 }), at = () => { const { b, from, t0 } = r.current; return b.ms ? turned(from, b.to, Math.min(1, (Date.now() - t0) / b.ms)) : b.to; };
  if (r.current.b !== b) r.current = { from: at(), b, t0: Date.now() };
  return at;
}

/** El camión del mapa: el mismo modelo de la web, en el dibujo que corresponde a su rumbo. */
function TruckMark({ at, size, ms, bearing, live, night }: { at: Spot; size: TruckSize; ms: number; bearing: Bearing; live: boolean; night: boolean }) {
  const quiet = useStill(), [p, set] = useState(at), faced = useTurned(bearing), now = useRef(p); now.current = p;
  useEffect(() => {
    const from = now.current, to = { ...at, heading: at.heading ?? from.heading }, far = Math.abs(to.lat - from.lat) + Math.abs(to.lon - from.lon) > 0.01;
    if (quiet || !ms || far || (from.lat === to.lat && from.lon === to.lon)) { set(to); return; }
    const t0 = Date.now(), h0 = from.heading ?? to.heading, path = along([[from.lon, from.lat], ...rest([...(at.via ?? []), [to.lon, to.lat]], [from.lon, from.lat])]); let frame = 0, painted = -40;
    // De a 30 cuadros por segundo y solo hasta llegar: parado no gasta nada.
    const tick = () => {
      const t = Date.now() - t0, x = Math.min(1, t / ms);
      if (x === 1 || t - painted >= 32) { painted = t; const p = path(x); set({ ...to, lat: p.lat, lon: p.lon, heading: p.course !== null && to.heading !== null ? turned(now.current.heading ?? p.course, p.course, 0.3) : h0 === null || to.heading === null ? to.heading : turned(h0, to.heading, Math.min(1, x * 2)) }); }
      if (x < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [at.key, at.lat, at.lon, quiet]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sin rumbo se lo ve de costado y de frente a la persona.
  const turn = p.heading === null ? 2 : ((p.heading - faced()) / 360) * TURNS, data = useMemo(() => point(p), [p.lat, p.lon]);
  return (
    <GeoJSONSource id="camion" data={data}>
      <Layer id="camion-luz" type="circle" paint={{ 'circle-radius': live ? 40 : 34, 'circle-color': night ? '#7CC0E6' : '#0D5B83', 'circle-opacity': 0.16, 'circle-pitch-alignment': 'map' }} />
      <Layer id="camion-dibujo" type="symbol" layout={{ 'icon-image': mapTruck(size, turn), 'icon-size': 1.35, 'icon-allow-overlap': true, 'icon-ignore-placement': true }} />
    </GeoJSONSource>
  );
}

export interface DriveMapProps {
  mapRef: RefObject<MapRef | null>; at: Spot | null; size: TruckSize; live: boolean; night: boolean;
  /** Recorrido ya hecho, por tramos con señal. */ lines: [number, number][][] | null; guide: GuideView | null; to: { lat: number; lon: number } | null;
  /** Lo que tapan los paneles. */ top: number; bottom: number;
  follow: boolean; onFollow: (on: boolean) => void; /** Eligiendo un punto: el mapa queda libre y plano. */ picking: boolean; /** Desde dónde se empieza a elegir, si ya había un punto. */ pickAt: { lat: number; lon: number } | null; onHold: (at: { lat: number; lon: number }) => void; /** Cambia para mostrar el trayecto entero. */ overview: number;
  onMove: (moving: boolean) => void;
}
/** El mapa del conductor. Es uno solo: al iniciar no se cambia de pantalla, la cámara baja hasta el camión. */
export const DriveMap = memo(function DriveMap({ mapRef, at, size, live, night, lines, guide, to, top, bottom, follow, onFollow, picking, pickAt, onHold, overview, onMove }: DriveMapProps) {
  const style = useMapStyle(night), quiet = useStill(), cam = useRef<CameraRef>(null), [ready, setReady] = useState(false), ms = useStep(at);
  const seen = useRef<'lejos' | 'cerca' | 'viaje'>('lejos'), busyUntil = useRef(0), heading = useRef(0), [bearing, aim] = useState<Bearing>({ to: 0, ms: 0 }), setBearing = (to: number, ms: number) => aim((b) => (b.to === to && ms ? b : { to, ms: quiet ? 0 : ms })), [landed, setLanded] = useState(0), start = useRef(at).current;
  // Sin internet el fondo puede no cargar nunca: se acerca igual.
  useEffect(() => { const t = setTimeout(() => setReady(true), 3500); return () => clearTimeout(t); }, []);
  // Al terminar un acercamiento se acomoda con lo que haya cambiado mientras duraba.
  const landing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(landing.current), []);
  const padding = { top: live ? top + 120 : top, right: 0, bottom, left: 0 };

  useEffect(() => {
    if (!ready || !at || !follow || picking) return;
    if (live && at.heading !== null) heading.current = at.heading;
    const want = live ? 'viaje' : 'cerca', center = [at.lon, at.lat] as [number, number], turn = live ? heading.current : 0, now = Date.now();
    const stop = live ? { center, ...DRIVE, bearing: turn, padding } : { center, ...NEAR, padding };
    if (quiet) cam.current?.jumpTo(stop);
    else if (seen.current !== want) {
      // Al entrar baja desde el país hasta la persona; al iniciar, desde ahí hasta ir detrás del camión.
      const fly = seen.current === 'lejos' ? 2600 : 2200; busyUntil.current = now + fly;
      clearTimeout(landing.current); landing.current = setTimeout(() => setLanded((n) => n + 1), fly + 50);
      cam.current?.flyTo({ ...stop, duration: fly, easing: 'fly' });
    } else if (now < busyUntil.current - 200) return;
    else cam.current?.easeTo({ ...stop, duration: live ? Math.max(700, ms) : 900, easing: live ? 'linear' : 'ease' });
    setBearing(turn, seen.current !== want ? (seen.current === 'lejos' ? 2600 : 2200) : Math.max(700, ms)); seen.current = want;
  }, [ready, at?.key, at?.lat, at?.lon, live, follow, picking, top, bottom, quiet, landed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Corregir un punto se hace de cerca, viendo las casas.
  useEffect(() => { const c = pickAt ?? at; if (picking) cam.current?.easeTo({ ...(c ? { center: [c.lon, c.lat] as [number, number] } : {}), pitch: 0, bearing: 0, zoom: pickAt ? 17 : 13.5, padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: quiet ? 0 : 900 } as never); }, [picking]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!overview || !guide) return;
    const lon = guide.line.map((p) => p[0]), lat = guide.line.map((p) => p[1]); seen.current = 'lejos'; setBearing(0, 1400);
    cam.current?.fitBounds([Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], { padding: { top: top + 30, right: 50, bottom: bottom + 40, left: 50 }, pitch: 0, bearing: 0, duration: quiet ? 0 : 1400 });
  }, [overview]); // eslint-disable-line react-hooks/exhaustive-deps
  // Al soltar el mapa y volver a seguir, se acerca de nuevo.
  useEffect(() => { if (!follow) seen.current = 'lejos'; }, [follow]);

  const trail = useMemo<GeoJSON.Feature>(() => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines ?? [] } }), [lines]), end = useMemo(() => to && point(to), [to?.lat, to?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Map ref={mapRef} style={{ flex: 1 }} mapStyle={style} attribution={false} logo={false} compass={false} touchPitch={false} onDidFinishLoadingMap={() => setReady(true)}
      onLongPress={(e) => { const [lon, lat] = e.nativeEvent.lngLat; if (!picking && !live) onHold({ lat, lon }); }}
      onRegionWillChange={(e) => { if (picking) onMove(true); if (e.nativeEvent.userInteraction && !picking) onFollow(false); }}
      onRegionDidChange={(e) => { if (picking) onMove(false); if (!follow || picking) setBearing(Math.round((e.nativeEvent.bearing ?? 0) / 6) * 6, 0); }}>
      <Camera ref={cam} initialViewState={start ? { center: [start.lon, start.lat], zoom: live ? 13 : 10 } : PARAGUAY} />
      <Images key={size} images={MAP_TRUCKS[size]} />
      <GuideLine guide={guide} night={night} still={quiet} />
      <GeoJSONSource id="recorrido" data={trail}>
        <Layer id="recorrido-borde" type="line" layout={ROUND} paint={{ 'line-color': night ? '#0C192C' : '#FFFFFF', 'line-width': 9 }} />
        <Layer id="recorrido-linea" type="line" layout={ROUND} paint={{ 'line-color': night ? '#7CC0E6' : '#0D5B83', 'line-width': 5 }} />
      </GeoJSONSource>
      {end ? <GeoJSONSource id="destino" data={end}>
        <Layer id="destino-luz" type="circle" paint={{ 'circle-radius': 20, 'circle-color': '#1D8FD1', 'circle-opacity': 0.2 }} />
        <Layer id="destino-punto" type="circle" paint={{ 'circle-radius': 8, 'circle-color': '#FFFFFF', 'circle-stroke-width': 5, 'circle-stroke-color': '#0D5B83' }} />
      </GeoJSONSource> : null}
      {at && !picking ? <TruckMark at={at} size={size} ms={ms} bearing={bearing} live={live} night={night} /> : null}
    </Map>
  );
});
