import { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Text, useColorScheme, View } from 'react-native';
import { Camera, Map } from '@maplibre/maplibre-react-native';
import type { MapRef } from '@maplibre/maplibre-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Place } from '../platform/api.ts';
import { useMapStyle } from './map-style.ts';
import { Button, Card, Field, T, useAction, useApp, useTheme } from './kit.tsx';

/** Adónde va. Un lugar de ALAS, un punto buscado o marcado, o solo lo que se escribió. */
export interface Destination { text: string; place: Place | null; spot: { lat: number; lon: number } | null }
export const NOWHERE: Destination = { text: '', place: null, spot: null };
interface Found { id: string; name: string; detail: string; lat: number; lon: number }

export function DestinationPicker({ value, onChange, onMap }: { value: Destination; onChange: (d: Destination) => void; onMap: () => void }) {
  const { rt } = useApp(), boot = rt.bootstrap(), q = value.text.trim(), low = q.toLowerCase(), [found, setFound] = useState<Found[]>([]), chosen = value.place ?? value.spot;
  useEffect(() => {
    if (chosen || low.length < 2) { setFound([]); return; }
    let alive = true; const near = rt.recorder.lastFix;
    // Sin conexión quedan los lugares de ALAS y el texto escrito.
    const t = setTimeout(() => { rt.authed<{ items: Found[] }>('GET', `/geo/search?limit=5&q=${encodeURIComponent(low.slice(0, 100))}${near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lon.toFixed(3)}` : ''}`).then((r) => { if (alive) setFound(r.items); }, () => { if (alive) setFound([]); }); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [rt, low, chosen]);
  if (chosen) return <Card selected onPress={() => onChange(NOWHERE)}><T soft>Destino</T><T bold>{value.place?.name ?? value.text}</T><T soft>Quitar</T></Card>;
  const own = low ? (boot?.places ?? []).filter((p) => p.name.toLowerCase().includes(low)).slice(0, 3) : [];
  return <>
    <Field label="Destino (opcional)" value={value.text} onChangeText={(text) => onChange({ text, place: null, spot: null })} maxLength={200} placeholder="Ciudad o calle" autoCorrect={false} />
    {own.map((p) => <Card key={p.id} onPress={() => onChange({ text: '', place: p, spot: null })}><T bold>{p.name}</T></Card>)}
    {found.map((p) => <Card key={p.id} onPress={() => onChange({ text: p.name, place: null, spot: { lat: p.lat, lon: p.lon } })}><T bold>{p.name}</T>{p.detail ? <T soft>{p.detail}</T> : null}</Card>)}
    <Button kind="plain" label="Marcar en el mapa" onPress={onMap} />
  </>;
}

/** El mapa se mueve debajo del marcador, que queda fijo en el centro. */
export function PickOnMap({ onPick, onCancel }: { onPick: (d: Destination) => void; onCancel: () => void }) {
  const { rt } = useApp(), c = useTheme(), insets = useSafeAreaInsets(), night = useColorScheme() === 'dark', map = useRef<MapRef>(null), lift = useRef(new Animated.Value(0)).current, [busy, run] = useAction(), [loaded, setLoaded] = useState(false);
  const from = useRef(rt.recorder.lastFix).current, style = useMapStyle(night), cancel = useRef(onCancel); cancel.current = onCancel;
  useEffect(() => { const b = BackHandler.addEventListener('hardwareBackPress', () => { cancel.current(); return true; }); return () => b.remove(); }, []);
  const up = (on: boolean) => Animated.spring(lift, { toValue: on ? 1 : 0, useNativeDriver: true, speed: 20, bounciness: on ? 0 : 12 }).start();
  const pick = () => run(async () => {
    const at = await map.current!.getCenter(), spot = { lat: at[1], lon: at[0] };
    // Con nombre se entiende en los reportes; sin respuesta queda como punto.
    const near = await Promise.race([rt.authed<{ item: { name: string } | null }>('GET', `/geo/near?lat=${spot.lat.toFixed(6)}&lon=${spot.lon.toFixed(6)}`).catch(() => null), new Promise<null>((r) => setTimeout(r, 3000, null))]);
    onPick({ text: near?.item ? `Cerca de ${near.item.name}`.slice(0, 200) : 'Punto en el mapa', place: null, spot });
  });
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* El marcador se centra sobre el mapa, no sobre la pantalla: abajo están los botones. */}
      <View style={{ flex: 1 }}>
      <Map ref={map} style={{ flex: 1 }} mapStyle={style} attribution logo={false} touchPitch={false} onDidFinishLoadingMap={() => setLoaded(true)} onRegionWillChange={() => up(true)} onRegionDidChange={() => up(false)}>
        <Camera initialViewState={{ center: from ? [from.lon, from.lat] : [-57.6, -25.3], zoom: from ? 13 : 9 }} />
      </Map>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: 'rgba(11,58,85,0.35)' }} />
        <Animated.View style={{ position: 'absolute', transform: [{ translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [-24, -40] }) }, { rotate: '-45deg' }] }}>
          <View style={{ width: 36, height: 36, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomRightRadius: 18, backgroundColor: '#0D5B83', borderWidth: 3, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#FFFFFF' }} /></View>
        </Animated.View>
      </View>
      <View style={{ position: 'absolute', left: 8, top: insets.top + 8, backgroundColor: c.card, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }} pointerEvents="none"><Text style={{ color: c.text, fontSize: 12 }}>OpenFreeMap © OpenMapTiles · Datos © OpenStreetMap</Text></View>
      </View>
      <View style={{ padding: 16, paddingBottom: insets.bottom + 16, gap: 10, backgroundColor: c.card }}><Button label="Elegir este punto" busy={busy} disabled={!loaded} onPress={pick} /><Button kind="plain" label="Volver" disabled={busy} onPress={onCancel} /></View>
    </View>
  );
}
