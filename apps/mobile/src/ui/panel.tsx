import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Animated, BackHandler, Easing, Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Round, useTheme } from './kit.tsx';
import { useStill } from './motion.tsx';

/** Se abre sobre el mapa, desde abajo, sin salir de él. */
export function Panel({ title, onClose, head, children }: { title: string; onClose: () => void; /** Queda fijo arriba. */ head?: ReactNode; children: ReactNode }) {
  const c = useTheme(), i = useSafeAreaInsets(), quiet = useStill(), v = useRef(new Animated.Value(quiet ? 1 : 0)).current, close = useRef(onClose);
  const leave = () => { Keyboard.dismiss(); if (quiet) onClose(); else Animated.timing(v, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => onClose()); };
  close.current = leave;
  useEffect(() => { if (!quiet) Animated.timing(v, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const b = BackHandler.addEventListener('hardwareBackPress', () => { close.current(); return true; }); return () => b.remove(); }, []);
  return (
    <Animated.View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: v.interpolate({ inputRange: [0, 0.5], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }] }]}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: i.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 72 }}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.3} style={{ color: c.text, fontSize: 26, fontWeight: '300', flexShrink: 1 }}>{title}</Text>
          <Round name="cerrar" label="Cerrar" size={48} onPress={leave} />
        </View>
        {head ? <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>{head}</View> : null}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: i.bottom + 28, gap: 10 }}>{children}</ScrollView>
      </KeyboardAvoidingView>
    </Animated.View>
  );
}
