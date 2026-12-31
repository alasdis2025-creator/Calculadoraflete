import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, Easing, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { link } from '../platform/link.ts';
import { Pop, useStill } from './motion.tsx';

export const useLink = () => useSyncExternalStore(link.subscribe, link.up);
const BLUE = '#1F8FD6', RED = '#E5484D';
/** Azul: el servidor contesta. Rojo: no, y todo queda guardado en el teléfono. */
export function LinkDot({ size = 9, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  const up = useLink(), v = useRef(new Animated.Value(0)).current, still = useStill(), color = up === false ? RED : BLUE;
  useEffect(() => {
    if (up === null || still) { v.setValue(0); return; }
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 1700, easing: Easing.out(Easing.quad), useNativeDriver: true }), Animated.delay(up ? 1500 : 700), Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true })]));
    a.start(); return () => a.stop();
  }, [up, still, v]);
  if (up === null) return null;
  const dot = { width: size, height: size, borderRadius: size / 2, backgroundColor: color };
  return (
    <View accessible accessibilityLabel={up ? 'Servidor en línea' : 'Sin servidor. Todo queda guardado'} pointerEvents="none" style={[{ width: size, height: size }, style]}>
      <Animated.View style={[dot, { position: 'absolute', opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 2.7] }) }] }]} />
      <Pop key={color}><View style={dot} /></Pop>
    </View>
  );
}
