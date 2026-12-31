import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { TextInputProps } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loginLayout } from '../../domain/login-layout.ts';
import { play } from '../../platform/sound.ts';
import { LinkDot, useLink } from '../link.tsx';
import { messageOf, Notice, useAction, useApp } from '../kit.tsx';

/** El mismo ingreso que la web: lavanda, el mapa arriba y dos líneas. No sigue el modo oscuro. */
const C = { bg: '#E3E9F6', ink: '#132437', soft: '#4A5B6C', line: '#A9BADB', brand: '#0D5B83', bad: '#B42318' };
type Input = React.ComponentRef<typeof TextInput>;
const greeting = () => { const h = new Date().getHours(); return h < 5 || h >= 19 ? 'Buenas noches' : h < 12 ? 'Buen día' : 'Buenas tardes'; };

/** Sube y aparece. Con "reducir movimiento" ya está puesto. */
function Rise({ v, from, children }: { v: Animated.Value; from: number; children: React.ReactNode }) {
  const p = v.interpolate({ inputRange: [from, from + 0.5], outputRange: [0, 1], extrapolate: 'clamp' });
  return <Animated.View style={{ opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }}>{children}</Animated.View>;
}

function Line({ label, bad, side, input, ...p }: TextInputProps & { label: string; bad: boolean; side?: React.ReactNode; input?: React.RefObject<Input | null> }) {
  const [on, setOn] = useState(false);
  return (
    <View>
      <Text style={{ color: on ? C.brand : C.soft, fontSize: 14, fontWeight: '500' }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1.5, borderColor: bad ? C.bad : on ? C.brand : C.line }}>
        <TextInput ref={input} {...p} onFocus={() => setOn(true)} onBlur={() => setOn(false)} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} spellCheck={false} selectionColor={C.brand} cursorColor={C.brand} keyboardAppearance="light" style={{ flex: 1, minHeight: 50, paddingVertical: 8, paddingHorizontal: 0, color: C.ink, fontSize: 19 }} />
        {side}
      </View>
    </View>
  );
}

export function Login({ again = false }: { again?: boolean }) {
  const { rt, refresh, back } = useApp(), i = useSafeAreaInsets(), { width, height } = useWindowDimensions();
  const [username, setUsername] = useState(rt.session?.user.username ?? ''), [password, setPassword] = useState(''), [shown, setShown] = useState(false), [error, setError] = useState('');
  const [busy, run] = useAction(), [typing, setTyping] = useState(false), second = useRef<Input>(null);
  const enter = useRef(new Animated.Value(0)).current, pulse = useRef(new Animated.Value(0)).current;
  const up = useLink() === true, pending = rt.store.pendingCount(), ready = !!username.trim() && !!password, map = loginLayout({ width, height, top: i.top, bottom: i.bottom, typing });

  useEffect(() => {
    const ios = Platform.OS === 'ios', a = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setTyping(true)), b = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setTyping(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  useEffect(() => {
    let alive = true, loop: Animated.CompositeAnimation | null = null;
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((still) => {
      if (!alive) return;
      if (still) { enter.setValue(1); return; }
      Animated.timing(enter, { toValue: 1, duration: 1100, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      loop = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 2200, easing: Easing.out(Easing.quad), useNativeDriver: true }), Animated.delay(900)]));
      loop.start();
    });
    return () => { alive = false; loop?.stop(); };
  }, [enter, pulse]);

  const submit = () => {
    if (!ready || busy) return;
    Keyboard.dismiss(); setError('');
    run(async () => {
      try { await rt.login(username, password); } catch (e) { setPassword(''); setError(messageOf(e)); play('error'); return; }
      play('guardado');
      setPassword(''); refresh(); if (again) back();
    });
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: map ? 'flex-end' : 'center', paddingTop: i.top + 16, paddingBottom: (typing ? 16 : i.bottom + 34), paddingHorizontal: 28 }}>
        {map ? <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 24 }} accessible={false} importantForAccessibility="no-hide-descendants">
          <Animated.View style={{ width: map.width, height: map.height, opacity: enter, transform: [{ scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }}>
            <Animated.View style={[s.wave, { left: map.width * 0.607 - 30, top: map.height * 0.711 - 30, opacity: pulse.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.55, 0] }), transform: [{ scaleY: 0.5 }, { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1.2] }) }] }]} />
            <Image source={require('../../../assets/mapa.png')} style={{ width: map.width, height: map.height }} resizeMode="contain" fadeDuration={0} />
          </Animated.View>
        </View> : null}
        <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
          <Rise v={enter} from={0.1}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: map ? 26 : 18 }} accessible accessibilityRole="header" accessibilityLabel="ALAS Fleet">
              <Image source={require('../../../assets/logo.png')} style={{ width: 107, height: 34 }} resizeMode="contain" fadeDuration={0} />
              <View style={{ width: 1, height: 28, backgroundColor: C.brand, opacity: 0.25 }} />
              <Text maxFontSizeMultiplier={1.1} style={{ color: C.brand, fontSize: 30, fontWeight: '300' }}>Fleet</Text>
              <LinkDot style={{ marginLeft: -6, marginTop: 9 }} />
            </View>
          </Rise>
          <Rise v={enter} from={0.2}>
            {typing ? null : <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: map ? 20 : 14 }}>
              <Text style={{ color: C.ink, fontSize: 24, fontWeight: '300' }}>{greeting()}</Text>
              {again ? <Pressable onPress={back} hitSlop={8} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: C.brand, fontSize: 17, fontWeight: '600' }}>Volver</Text></Pressable> : null}
            </View>}
            {pending > 0 && up && !typing ? <View style={{ marginBottom: 16 }}><Notice tone="ok">Entrá para enviar tus repartos guardados.</Notice></View> : null}
          </Rise>
          <Rise v={enter} from={0.3}>
            <View style={{ gap: map ? 20 : 14 }}>
              <Line label="Usuario" bad={!!error} value={username} onChangeText={setUsername} autoComplete="username" textContentType="username" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => second.current?.focus()} />
              <Line label="Contraseña" bad={!!error} input={second} value={password} onChangeText={setPassword} secureTextEntry={!shown} autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={submit}
                side={<Pressable onPress={() => setShown(!shown)} hitSlop={8} accessibilityRole="button" accessibilityLabel={shown ? 'Ocultar contraseña' : 'Mostrar contraseña'} style={{ minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' }}><Text style={{ color: C.brand, fontSize: 15, fontWeight: '600' }}>{shown ? 'Ocultar' : 'Ver'}</Text></Pressable>} />
            </View>
            {error ? <Text accessibilityRole="alert" style={{ color: C.bad, fontSize: 16, fontWeight: '600', marginTop: 12 }}>{error}</Text> : null}
          </Rise>
          <Rise v={enter} from={0.42}>
            <Pressable onPress={submit} disabled={!ready || busy} accessibilityRole="button" accessibilityState={{ disabled: !ready || busy, busy }}
              style={({ pressed }) => [s.enter, { marginTop: map ? 28 : 20 }, ready || busy ? { backgroundColor: C.brand, borderColor: C.brand } : { backgroundColor: 'rgba(255,255,255,.55)', borderColor: C.line }, pressed ? { transform: [{ scale: 0.985 }], opacity: 0.92 } : null]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: ready ? '#fff' : C.soft, fontSize: 18, fontWeight: '600' }}>Ingresar</Text>}
            </Pressable>
          </Rise>
        </View>
      </ScrollView>
      {map ? <Text style={{ position: 'absolute', right: 12, bottom: i.bottom + 6, fontSize: 10, color: C.soft }}>© OpenStreetMap</Text> : null}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  enter: { minHeight: 56, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  wave: { position: 'absolute', width: 60, height: 60, borderRadius: 30, borderWidth: 1.5, borderColor: '#17729E' },
});
