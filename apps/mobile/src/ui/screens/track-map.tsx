import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Text, useColorScheme, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { simplify } from '@alas/core/gps';
import { destinationOf } from '../../domain/destination.ts';
import { fmtDuration, fmtKm, fmtSpeed, NO_DATA } from '../../domain/format.ts';
import type { PointRow, TripRow } from '../../data/store.ts';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '../../platform/config.ts';
import { offlineStyle } from '../../platform/offlineMap.ts';
import { Button, Page, Row, Stat, Stats, T, useApp, useNow, useTheme } from '../kit.tsx';

/** Tramos con señal. Entre uno y otro no se dibuja nada: no se sabe por dónde fue. */
function segments(points: PointRow[], gapMs: number, maxAccuracyM: number): [number, number][][] {
  const out: PointRow[][] = [];
  let prev: PointRow | null = null;
  for (const p of points) {
    if (p.accuracy_m !== null && p.accuracy_m > maxAccuracyM) continue;
    if (!prev || p.t_ms - prev.t_ms > gapMs) out.push([]);
    out.at(-1)!.push(p);
    prev = p;
  }
  return out.filter((s) => s.length > 1).map((s) => simplify(s, 10).map((p) => [p.lon, p.lat]));
}

export function TrackMap({ tripId }: { tripId: string }) {
  const { rt } = useApp(), c = useTheme(), night = useColorScheme() === 'dark';
  // En viaje se lee seguido para que la línea avance con el camión.
  const [follow, setFollow] = useState(true), now = useNow(3_000);
  const trip: TripRow | null = rt.store.trip(tripId), last = rt.store.lastPoint(tripId), lastSeq = last?.seq ?? 0;
  const view = useMemo(() => {
    const cfg = rt.store.tracking(), lines = segments(rt.store.points(tripId), cfg.gapS * 1000, cfg.maxAccuracyM), all = lines.flat();
    const lon = all.map((p) => p[0]), lat = all.map((p) => p[1]);
    return { lines, bounds: all.length ? [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)] as [number, number, number, number] : null };
  }, [rt, tripId, lastSeq]);

  // Las zonas descargadas son del mapa claro: sin internet se usa ese, también de noche.
  const offline = rt.recorder.phone.online === false;
  const style = useMemo(() => (offline ? offlineStyle(rt.store) ?? MAP_STYLE_LIGHT : night ? MAP_STYLE_DARK : MAP_STYLE_LIGHT), [rt, offline, night]);

  if (!trip) return <Page title="Recorrido"><T>Viaje no encontrado.</T></Page>;
  if (!last) return <Page title="Recorrido"><T>{trip.last_seq ? 'Enviado. Detalle en la oficina.' : 'Sin puntos todavía.'}</T><Row label="Km GPS" value={trip.last_seq ? fmtKm(trip.distance_m) : NO_DATA} /></Page>;
  const live = Boolean(trip.active), lastFix = rt.recorder.lastFix, fresh = rt.recorder.lastFixAt !== null && now - rt.recorder.lastFixAt < 30_000;
  const target = live ? destinationOf(trip, rt.bootstrap()) : null, to = target !== null && typeof target !== 'string' ? target : null;
  const camera = live || !view.bounds ? { center: [last.lon, last.lat] as [number, number], zoom: 13 } : { bounds: view.bounds, padding: { top: 60, right: 40, bottom: 60, left: 40 } };
  return (
    <Frame title={`${trip.plate} · ${fmtKm(trip.distance_m)}`}>
      <Map style={{ flex: 1 }} mapStyle={style} attribution logo={false} touchPitch={false} onRegionWillChange={(e) => { if (e.nativeEvent.userInteraction) setFollow(false); }}>
        <Camera initialViewState={camera} {...(live && follow ? { center: [last.lon, last.lat] as [number, number], duration: 900, easing: 'ease' as const } : {})} />
        <GeoJSONSource id="recorrido" data={{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: view.lines } }}>
          <Layer id="recorrido-borde" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#FFFFFF', 'line-width': 9 }} />
          <Layer id="recorrido-linea" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#0D5B83', 'line-width': 5 }} />
        </GeoJSONSource>
        {to ? <GeoJSONSource id="destino" data={{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [to.lon, to.lat] } }}>
          <Layer id="destino-punto" type="circle" paint={{ 'circle-radius': 8, 'circle-color': '#FFFFFF', 'circle-stroke-width': 5, 'circle-stroke-color': '#0D5B83' }} />
        </GeoJSONSource> : null}
        <GeoJSONSource id="posicion" data={{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [last.lon, last.lat] } }}>
          <Layer id="posicion-punto" type="circle" paint={{ 'circle-radius': 9, 'circle-color': '#E4572E', 'circle-stroke-width': 3, 'circle-stroke-color': '#FFFFFF' }} />
        </GeoJSONSource>
      </Map>
      {live ? <View style={{ position: 'absolute', left: 12, right: 12, top: 12, backgroundColor: c.card, borderRadius: 16, padding: 14 }} pointerEvents="none">
        <Stats><Stat label="Recorrido" value={fmtKm(trip.distance_m)} /><Stat label="Tiempo" value={fmtDuration(now - trip.started_ms)} /><Stat label="Velocidad" value={fresh ? fmtSpeed(lastFix?.speedMps ?? null) : NO_DATA} /></Stats>
      </View> : null}
      {live && !follow ? <View style={{ position: 'absolute', left: 12, right: 12, bottom: 44 }}><Button label="Seguir camión" onPress={() => setFollow(true)} /></View> : null}
      <View style={{ position: 'absolute', left: 8, bottom: 8, backgroundColor: c.card, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }} pointerEvents="none">
        <Text style={{ color: c.text, fontSize: 12 }}>OpenFreeMap © OpenMapTiles · Datos © OpenStreetMap</Text>
      </View>
    </Frame>
  );
}

/** Pantalla sin desplazamiento: el mapa maneja sus propios gestos. */
function Frame({ title, children }: { title: string; children: ReactNode }) {
  const { back } = useApp(), c = useTheme(), insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 10, gap: 8 }}><T bold>{title}</T><Button kind="plain" label="Volver" onPress={back} /></View>
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
