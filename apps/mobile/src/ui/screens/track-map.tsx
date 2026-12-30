import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, useColorScheme, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { segments } from '../../domain/track.ts';
import { nameById } from '../../domain/truck.ts';
import { fmtDateTime, fmtDuration, fmtKm, NO_DATA } from '../../domain/format.ts';
import type { PointRow, TripRow } from '../../data/store.ts';
import { useMapStyle } from '../map-style.ts';
import { Page, Round, Row, Stat, T, useApp, useTheme } from '../kit.tsx';
import { Rise, useCount, useStill } from '../motion.tsx';

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
/** El recorrido de un viaje terminado. */
export function TrackMap({ tripId }: { tripId: string }) {
  const { rt } = useApp(), trip = rt.store.trip(tripId), last = rt.store.lastPoint(tripId);
  if (!trip) return <Page title="Recorrido"><T>Viaje no encontrado.</T></Page>;
  if (!last) return <Page title="Recorrido"><T>{trip.last_seq ? 'Enviado. Detalle en la oficina.' : 'Sin puntos de GPS.'}</T><Row label="Recorrido" value={trip.last_seq ? fmtKm(trip.distance_m) : NO_DATA} /></Page>;
  return <Track trip={trip} last={last} />;
}
function Track({ trip, last }: { trip: TripRow; last: PointRow }) {
  const { rt, back } = useApp(), c = useTheme(), i = useSafeAreaInsets(), night = useColorScheme() === 'dark', style = useMapStyle(night), quiet = useStill(), cam = useRef<CameraRef>(null), [ready, setReady] = useState(false), km = useCount(trip.distance_m, 0);
  const view = useMemo(() => {
    const cfg = rt.store.tracking(), lines = segments(rt.store.points(trip.id), cfg.gapS * 1000, cfg.maxAccuracyM), all = lines.flat(), lon = all.map((p) => p[0]), lat = all.map((p) => p[1]);
    return { lines, first: all[0] ?? null, bounds: all.length ? [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)] as [number, number, number, number] : null };
  }, [rt, trip.id]);
  useEffect(() => { const t = setTimeout(() => setReady(true), 3500); return () => clearTimeout(t); }, []);
  useEffect(() => { if (ready && view.bounds) cam.current?.fitBounds(view.bounds, { padding: { top: i.top + 90, right: 46, bottom: i.bottom + 230, left: 46 }, duration: quiet ? 0 : 1500 }); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const track = useMemo<GeoJSON.Feature>(() => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: view.lines } }), [view]);
  const ends = useMemo<GeoJSON.FeatureCollection>(() => ({ type: 'FeatureCollection', features: ([[view.first, 0], [[last.lon, last.lat], 1]] as const).filter(([p]) => p).map(([p, fin]) => ({ type: 'Feature', properties: { fin }, geometry: { type: 'Point', coordinates: [...p!] } })) }), [view, last.lon, last.lat]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Map style={{ flex: 1 }} mapStyle={style} attribution={false} logo={false} compass={false} touchPitch={false} onDidFinishLoadingMap={() => setReady(true)}>
        <Camera ref={cam} initialViewState={{ center: [last.lon, last.lat], zoom: 9 }} />
        <GeoJSONSource id="recorrido" data={track}>
          <Layer id="recorrido-borde" type="line" layout={ROUND} paint={{ 'line-color': night ? '#0C192C' : '#FFFFFF', 'line-width': 9 }} />
          <Layer id="recorrido-linea" type="line" layout={ROUND} paint={{ 'line-color': night ? '#7CC0E6' : '#0D5B83', 'line-width': 5 }} />
        </GeoJSONSource>
        <GeoJSONSource id="puntas" data={ends}>
          <Layer id="puntas-punto" type="circle" paint={{ 'circle-radius': 8, 'circle-color': ['case', ['==', ['get', 'fin'], 1], '#0D5B83', '#FFFFFF'] as never, 'circle-stroke-width': 4, 'circle-stroke-color': ['case', ['==', ['get', 'fin'], 1], '#FFFFFF', '#0D5B83'] as never }} />
        </GeoJSONSource>
      </Map>
      <View style={{ position: 'absolute', left: 14, top: i.top + 10 }}><Round name="atras" label="Volver" onPress={back} /></View>
      <View style={{ position: 'absolute', left: 14, right: 14, bottom: i.bottom + 14, gap: 8 }}>
        <Text style={{ color: c.soft, fontSize: 10 }}>OpenFreeMap © OpenMapTiles · © OpenStreetMap</Text>
        <Rise by={50} style={{ backgroundColor: c.card, borderRadius: 28, padding: 18, gap: 12, boxShadow: c.shadow }}>
          <View><T big>{nameById(rt.bootstrap()?.trucks, trip.truck_id, trip.plate)}</T><T soft>{fmtDateTime(trip.started_ms)}</T>{trip.origin || trip.destination ? <T>{trip.origin ?? NO_DATA} → {trip.destination ?? NO_DATA}</T> : null}</View>
          <View style={{ flexDirection: 'row', gap: 12 }}><Stat icon="ruta" label="Recorrido" value={fmtKm(km)} /><Stat icon="reloj" label="Tiempo" value={trip.finished_ms === null ? 'En curso' : fmtDuration(trip.finished_ms - trip.started_ms)} /></View>
        </Rise>
      </View>
    </View>
  );
}
