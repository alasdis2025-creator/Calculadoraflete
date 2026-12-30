import { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Image, View } from 'react-native';
import type { Place } from '../platform/api.ts';
import { ICONS } from './art.ts';
import { Button, Card, Field, Item, Notice, T, useApp } from './kit.tsx';
import { Rise } from './motion.tsx';
import { Panel } from './panel.tsx';

/** Adónde va. Un lugar de ALAS, un punto buscado o marcado, o solo lo que se escribió. */
export interface Destination { text: string; place: Place | null; spot: { lat: number; lon: number } | null }
export const NOWHERE: Destination = { text: '', place: null, spot: null };
export const nameOf = (d: Destination): string => d.place?.name ?? d.text.trim();
export const spotOf = (d: Destination): { lat: number; lon: number } | null => d.place ?? d.spot;
interface Found { id: string; name: string; detail: string; lat: number; lon: number }

export function DestinationPanel({ near, now, moving, onPick, onMap, onClose }: { near: { lat: number; lon: number } | null; /** El destino actual, si se puede mover. */ now: string | null; /** En marcha. */ moving: boolean; onPick: (d: Destination) => void; /** Con nombre: lo escrito, para ubicarlo a mano. */ onMap: (name: string | null) => void; onClose: () => void }) {
  const { rt } = useApp(), [text, setText] = useState(''), low = text.trim().toLowerCase(), [found, setFound] = useState<Found[]>([]), at = useRef(near); at.current = near;
  useEffect(() => {
    if (low.length < 2) { setFound([]); return; }
    let alive = true; const p = at.current;
    // Sin conexión quedan los lugares de ALAS y el texto escrito.
    const t = setTimeout(() => { rt.authed<{ items: Found[] }>('GET', `/geo/search?limit=8&q=${encodeURIComponent(low.slice(0, 100))}${p ? `&lat=${p.lat.toFixed(3)}&lon=${p.lon.toFixed(3)}` : ''}`).then((r) => { if (alive) setFound(r.items); }, () => { if (alive) setFound([]); }); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [rt, low]);
  const own = (rt.bootstrap()?.places ?? []).filter((p) => !low || p.name.toLowerCase().includes(low)).slice(0, low ? 4 : 6);
  return (
    <Panel title="¿A dónde vas?" onClose={onClose} head={<Field label="Destino" icon="buscar" value={text} onChangeText={setText} maxLength={200} placeholder="Ciudad, calle o lugar" autoCorrect={false} autoFocus={!now} />}>
      {moving ? <Notice tone="warn">Solo con el camión parado.</Notice> : null}
      <Card style={{ paddingVertical: 4 }}>
        {now && !low ? <Item icon="precisa" label="Mover el destino" note={now} onPress={() => onMap(now)} /> : null}
        <Item icon="mapa" label={low.length > 1 ? `Ubicar "${text.trim()}" en el mapa` : 'Marcar en el mapa'} onPress={() => onMap(low.length > 1 ? text.trim() : null)} last />
      </Card>
      {own.length || found.length ? <Card style={{ paddingVertical: 4 }}>
        {own.map((p, n) => <Rise key={p.id} at={n} by={8}><Item icon="bandera" label={p.name} note="ALAS" onPress={() => onPick({ text: '', place: p, spot: null })} last={n === own.length + found.length - 1} /></Rise>)}
        {found.map((p, n) => <Rise key={p.id} at={n} by={8}><Item icon="pin" label={p.name} note={p.detail} onPress={() => onPick({ text: p.name, place: null, spot: { lat: p.lat, lon: p.lon } })} last={n === found.length - 1} /></Rise>)}
      </Card> : null}
      {low && !found.length ? <Button kind="plain" icon="nota" label="Usar sin ubicar" onPress={() => onPick({ text: text.trim(), place: null, spot: null })} /> : null}
      {!low && !own.length ? <T soft>Es opcional: podés salir sin destino.</T> : null}
    </Panel>
  );
}

/** El marcador queda fijo en el centro y el mapa se mueve debajo. */
export function MapPin({ moving, onCancel }: { moving: boolean; onCancel: () => void }) {
  const lift = useRef(new Animated.Value(0)).current, cancel = useRef(onCancel); cancel.current = onCancel;
  useEffect(() => { const b = BackHandler.addEventListener('hardwareBackPress', () => { cancel.current(); return true; }); return () => b.remove(); }, []);
  useEffect(() => { Animated.spring(lift, { toValue: moving ? 1 : 0, useNativeDriver: true, speed: 20, bounciness: moving ? 0 : 14 }).start(); }, [moving, lift]);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: 'rgba(11,58,85,0.4)', transform: [{ scale: lift.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }) }] }} />
      <Animated.View style={{ position: 'absolute', transform: [{ translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [-31, -48] }) }, { rotate: '-45deg' }] }}>
        <View style={{ width: 46, height: 46, borderTopLeftRadius: 23, borderTopRightRadius: 23, borderBottomRightRadius: 23, backgroundColor: '#0D5B83', borderWidth: 3, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
          <Image source={ICONS.bandera} style={{ width: 20, height: 20, transform: [{ rotate: '45deg' }] }} tintColor="#FFFFFF" />
        </View>
      </Animated.View>
    </View>
  );
}
