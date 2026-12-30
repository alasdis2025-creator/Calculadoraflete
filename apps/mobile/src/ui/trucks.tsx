import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, ScrollView, Text, View } from 'react-native';
import { findTrucks, plateText, sizeOf, truckNote, truckTitle } from '../domain/truck.ts';
import type { Truck } from '../platform/api.ts';
import { TRUCK_ART } from './art.ts';
import type { TruckSize } from './art.ts';
import { Card, Field, Icon, T, useTheme } from './kit.tsx';
import { Pop, Rise, Touch, useStill } from './motion.tsx';
import { Panel } from './panel.tsx';

/** El camión sobre la calle. En marcha, las líneas pasan por debajo y la carrocería se mece. */
export function TruckScene({ size, width, moving }: { size: TruckSize; width: number; moving: boolean }) {
  const c = useTheme(), quiet = useStill(), road = useRef(new Animated.Value(0)).current, sway = useRef(new Animated.Value(0)).current, on = moving && !quiet, h = width / 2;
  useEffect(() => {
    if (!on) { Animated.timing(sway, { toValue: 0, duration: 200, useNativeDriver: true }).start(); return; }
    const a = Animated.loop(Animated.timing(road, { toValue: 1, duration: 620, easing: Easing.linear, useNativeDriver: true }));
    const b = Animated.loop(Animated.sequence([1, -0.6, 0.4, 0].map((toValue) => Animated.timing(sway, { toValue, duration: 260, easing: Easing.inOut(Easing.quad), useNativeDriver: true }))));
    a.start(); b.start(); return () => { a.stop(); b.stop(); };
  }, [on, road, sway]);
  return (
    <View style={{ width, height: h + 8, overflow: 'hidden' }} accessible={false} importantForAccessibility="no-hide-descendants">
      <Animated.View style={{ position: 'absolute', left: -40, bottom: 2, flexDirection: 'row', gap: 16, opacity: on ? 1 : 0.5, transform: [{ translateX: road.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }] }}>
        {Array.from({ length: Math.ceil(width / 40) + 2 }, (_, i) => <View key={i} style={{ width: 24, height: 3, borderRadius: 2, backgroundColor: c.line }} />)}
      </Animated.View>
      <Animated.View style={{ transform: [{ translateY: sway.interpolate({ inputRange: [-1, 1], outputRange: [1, -1.4] }) }] }}><Image source={TRUCK_ART[size]} style={{ width, height: h }} resizeMode="contain" fadeDuration={0} /></Animated.View>
    </View>
  );
}

function TruckCard({ k, on, onPress, width }: { k: Truck; on: boolean; onPress: () => void; width: number }) {
  const c = useTheme(), quiet = useStill(), v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => { if (quiet) v.setValue(on ? 1 : 0); else Animated.spring(v, { toValue: on ? 1 : 0, useNativeDriver: true, speed: 12, bounciness: 9 }).start(); }, [on, v, quiet]);
  return (
    <Touch onPress={onPress} depth={0.96} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${truckTitle(k)}, ${plateText(k.plate)}${k.inUse ? ', en viaje' : ''}`}
      style={{ width, borderRadius: 22, borderWidth: 2, borderColor: on ? c.link : c.tint, backgroundColor: on ? c.okBg : c.tint, padding: 10, paddingTop: 8, minHeight: 138, overflow: 'hidden' }}>
      <Animated.View style={{ alignItems: 'center', opacity: k.inUse && !on ? 0.45 : 1, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-5, 3] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.04] }) }] }}>
        <Image source={TRUCK_ART[sizeOf(k)]} style={{ width: width - 26, height: (width - 26) / 2 }} resizeMode="contain" fadeDuration={0} />
      </Animated.View>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={{ color: c.text, fontSize: 16, fontWeight: '600', marginTop: 4 }}>{truckTitle(k)}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={{ color: k.inUse ? c.warn : c.soft, fontSize: 14, fontWeight: k.inUse ? '600' : '400' }}>{k.inUse ? 'En viaje' : truckTitle(k) === k.plate ? k.brand || 'Camión' : plateText(k.plate)}</Text>
      <View style={{ position: 'absolute', top: 8, right: 8 }}><Pop on={on}><View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={16} color={c.onPrimary} /></View></Pop></View>
    </Touch>
  );
}

const FEW = 6;
/** Los camiones de su proveedor, para deslizar y tocar. Con muchos, además se buscan. */
export function TruckStrip({ trucks, value, onPick, onAll, wide }: { trucks: Truck[]; value: string | null; onPick: (k: Truck) => void; onAll: () => void; wide: number }) {
  const c = useTheme(), list = useRef<React.ComponentRef<typeof ScrollView>>(null), w = trucks.length === 1 ? wide : trucks.length === 2 ? (wide - 10) / 2 : 152;
  // Uno elegido desde la búsqueda puede estar lejos: se lo trae a la vista.
  useEffect(() => { const n = trucks.findIndex((k) => k.id === value); if (n > 0 && trucks.length > 2) list.current?.scrollTo({ x: Math.max(0, n * (w + 10) - 30), animated: true }); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ScrollView ref={list} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="radiogroup" style={{ flexGrow: 0, marginHorizontal: -18 }} contentContainerStyle={{ gap: 10, paddingHorizontal: 18 }}>
      {trucks.length > FEW ? <Touch onPress={onAll} accessibilityRole="button" accessibilityLabel="Buscar camión" style={{ width: 76, minHeight: 138, flexGrow: 1, borderRadius: 22, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center', gap: 8 }}><Icon name="buscar" size={24} color={c.link} /><Text maxFontSizeMultiplier={1.2} style={{ color: c.link, fontSize: 14, fontWeight: '600' }}>Buscar</Text></Touch> : null}
      {trucks.map((k, n) => <Rise key={k.id} at={n} by={12}><TruckCard k={k} on={k.id === value} onPress={() => onPick(k)} width={w} /></Rise>)}
    </ScrollView>
  );
}

export function TrucksPanel({ trucks, value, onPick, onClose }: { trucks: Truck[]; value: string | null; onPick: (k: Truck) => void; onClose: () => void }) {
  const c = useTheme(), [find, setFind] = useState(''), seen = findTrucks(trucks, find);
  return (
    <Panel title="Elegí tu camión" onClose={onClose} head={<Field label="Buscar" icon="buscar" value={find} onChangeText={setFind} placeholder="Nombre o chapa" autoCorrect={false} />}>
      {seen.map((k, n) => (
        <Rise key={k.id} at={n} by={10}><Card selected={k.id === value} onPress={() => onPick(k)} style={{ paddingVertical: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Image source={TRUCK_ART[sizeOf(k)]} style={{ width: 92, height: 46, opacity: k.inUse ? 0.45 : 1 }} resizeMode="contain" fadeDuration={0} />
            <View style={{ flex: 1 }}><T bold>{truckTitle(k)}</T><T soft>{truckNote(k) || 'Camión'}</T></View>
            {k.inUse ? <Text style={{ color: c.warn, fontSize: 14, fontWeight: '600' }}>En viaje</Text> : null}
          </View>
        </Card></Rise>))}
      {seen.length ? null : <T soft>Ninguno con ese nombre.</T>}
    </Panel>
  );
}
