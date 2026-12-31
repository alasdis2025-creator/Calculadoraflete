import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, View } from 'react-native';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';
import { play } from '../platform/sound.ts';

/** Todo lo que se mueve en la app. Lo mueve el teléfono (`useNativeDriver`), y quien pidió menos movimiento ve cada cosa ya en su lugar. */
let still = false;
const heard = new Set<(v: boolean) => void>(), hear = (v: boolean) => { still = v; heard.forEach((f) => f(v)); };
AccessibilityInfo.isReduceMotionEnabled().then(hear, () => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', hear);
export function useStill(): boolean {
  const [v, set] = useState(still);
  useEffect(() => { heard.add(set); set(still); return () => { heard.delete(set); }; }, []);
  return v;
}

/** Una pantalla que entra: desde la derecha al avanzar, desde la izquierda al volver. */
export function Enter({ from, children }: { from: number; children: ReactNode }) {
  const v = useRef(new Animated.Value(still || !from ? 1 : 0)).current;
  useEffect(() => { Animated.timing(v, { toValue: 1, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [v]);
  return <Animated.View style={{ flex: 1, opacity: v, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [40 * from, 0] }) }] }}>{children}</Animated.View>;
}

/** Sube y aparece. `at`: su turno en la cascada. */
export function Rise({ at = 0, by = 18, style, children }: { at?: number; by?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const v = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => { if (!still) Animated.timing(v, { toValue: 1, duration: 420, delay: Math.min(at, 8) * 55, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [by, 0] }) }] }]}>{children}</Animated.View>;
}

/** Aparece con rebote: tildes, marcadores, avisos chicos. */
export function Pop({ on = true, delay = 0, style, children }: { on?: boolean; delay?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const v = useRef(new Animated.Value(still && on ? 1 : 0)).current;
  useEffect(() => {
    if (still) { v.setValue(on ? 1 : 0); return; }
    const a = on ? Animated.spring(v, { toValue: 1, delay, useNativeDriver: true, speed: 14, bounciness: 13 }) : Animated.timing(v, { toValue: 0, duration: 140, useNativeDriver: true });
    a.start(); return () => a.stop();
  }, [on, v, delay]);
  return <Animated.View style={[style, { opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]}>{children}</Animated.View>;
}

/** Entra de costado, corto: el camión que se acaba de elegir. */
export function Slide({ by = -34, style, children }: { by?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const v = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => { if (!still) Animated.spring(v, { toValue: 1, useNativeDriver: true, speed: 9, bounciness: 6 }).start(); }, [v]);
  return <Animated.View style={[style, { opacity: v.interpolate({ inputRange: [0, 0.6], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [by, 0] }) }] }]}>{children}</Animated.View>;
}

/** Entra girando: el ícono de un botón que cambia de función. */
export function Turn({ children }: { children: ReactNode }) {
  const v = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => { if (!still) Animated.spring(v, { toValue: 1, useNativeDriver: true, speed: 13, bounciness: 10 }).start(); }, [v]);
  return <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }] }}>{children}</Animated.View>;
}

/** Salta una vez cuando pasa a estar elegido. */
export function Hop({ on, children }: { on: boolean; children: ReactNode }) {
  const v = useRef(new Animated.Value(0)).current, first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!on || still) return;
    v.setValue(0);
    const a = Animated.sequence([Animated.timing(v, { toValue: 1, duration: 150, easing: Easing.out(Easing.quad), useNativeDriver: true }), Animated.spring(v, { toValue: 0, useNativeDriver: true, speed: 16, bounciness: 14 })]);
    a.start(); return () => { a.stop(); v.setValue(0); };
  }, [on, v]);
  return <Animated.View style={{ transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.14] }) }] }}>{children}</Animated.View>;
}

/** Se hunde un poco mientras se lo toca. */
export function Touch({ style, children, depth = 0.97, pitch = 1, onPress, ...p }: Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children: ReactNode; depth?: number; /** El tono del toque. */ pitch?: number }) {
  const v = useRef(new Animated.Value(1)).current, to = (toValue: number) => { if (!still) Animated.spring(v, { toValue, useNativeDriver: true, speed: 40, bounciness: toValue === 1 ? 8 : 0 }).start(); };
  return <Pressable {...p} onPress={onPress ? (e) => { play('tocar', pitch); onPress(e); } : onPress} onPressIn={() => to(depth)} onPressOut={() => to(1)}><Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View></Pressable>;
}

/** Ondas que salen del centro. Solo mientras `on`: después no gasta nada. */
export function Waves({ on, size, color, rings = 2, ms = 2200 }: { on: boolean; size: number; color: string; rings?: number; ms?: number }) {
  const v = useRef(new Animated.Value(0)).current, quiet = useStill();
  useEffect(() => {
    if (!on || quiet) { v.setValue(0); return; }
    const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true })); a.start();
    return () => a.stop();
  }, [on, quiet, v, ms]);
  if (!on || quiet) return null;
  return <>{Array.from({ length: rings }, (_, i) => {
    // Cada onda va corrida: la segunda nace cuando la primera va por la mitad.
    const at = i / rings, steps = at ? [0, 1 - at, Math.min(1, 1 - at + 0.001), 1] : [0, 1], grow = at ? [at, 1, 0, at] : [0, 1];
    const k = v.interpolate({ inputRange: steps, outputRange: grow });
    return <Animated.View key={i} pointerEvents="none" style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, opacity: k.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.5, 0] }), transform: [{ scale: k.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1.5] }) }] }} />;
  })}</>;
}

/** Barra de avance. Sin valor conocido, va y viene. */
export function Bar({ value, color, track }: { value: number | null; color: string; track: string }) {
  const v = useRef(new Animated.Value(value ?? 0)).current, [w, setW] = useState(0), quiet = useStill();
  useEffect(() => {
    if (value === null) {
      if (quiet) { v.setValue(0.5); return; }
      v.setValue(0); const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad), useNativeDriver: true })); a.start(); return () => a.stop();
    }
    Animated.timing(v, { toValue: value, duration: quiet ? 0 : 450, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [value, quiet, v]);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 8, borderRadius: 4, backgroundColor: track, overflow: 'hidden' }}>
      <Animated.View style={{ height: 8, borderRadius: 4, width: value === null ? w * 0.35 : w, backgroundColor: color, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: value === null ? [-w * 0.35, w] : [-w, 0] }) }] }} />
    </View>
  );
}

/** El número corre hasta el valor nuevo en vez de saltar. `start`: desde dónde la primera vez. */
export function useCount(value: number, start = value): number {
  const quiet = useStill(), [n, set] = useState(quiet ? value : start), now = useRef(n); now.current = n;
  useEffect(() => {
    if (quiet || now.current === value) { set(value); return; }
    const from = now.current, t0 = Date.now(); let frame = 0, painted = 0;
    const tick = () => { const t = Date.now() - t0, x = Math.min(1, t / 800); if (x === 1 || t - painted >= 32) { painted = t; set(from + (value - from) * (1 - (1 - x) ** 3)); } if (x < 1) frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [value, quiet]);
  return n;
}
