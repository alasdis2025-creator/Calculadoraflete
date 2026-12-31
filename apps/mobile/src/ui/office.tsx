import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Image, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { requireNativeView } from 'expo';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { readSessionText } from '../domain/panel.ts';
import { needs } from '../domain/ready.ts';
import { API_URL } from '../platform/config.ts';
import { link } from '../platform/link.ts';
import type { Session } from '../platform/secure.ts';
import { resolveNeed } from '../platform/setup.ts';
import { availableUpdate, openUpdate } from '../platform/update.ts';
import { Button, Icon, useApp } from './kit.tsx';

interface PanelRef { atras(): Promise<boolean>; revisar(): Promise<void> }
interface PanelProps { ref?: React.Ref<PanelRef>; style: object; url: string; sesion: string; clave: string; onPanel(e: { nativeEvent: { tipo: string; dato: string } }): void }
let View0: React.ComponentType<PanelProps> | null = null;
const panel = () => (View0 ??= requireNativeView<PanelProps>('AvisoViaje') as React.ComponentType<PanelProps>);
const BG = '#DCE3F4', BRAND = '#0D5B83';

/** Administrador, supervisor, finanzas o proveedor: sus pantallas de siempre, dentro de la app. */
export function Office() {
  const { rt, refresh } = useApp(), i = useSafeAreaInsets(), Panel = panel(), ref = useRef<PanelRef>(null);
  const [state, setState] = useState<'abriendo' | 'lista' | 'sin-red'>('abriendo'), [turn, setTurn] = useState(0), [hide, setHide] = useState(0);
  // Se entregan una vez por apertura: la página avisa cuando su sesión cambia.
  const make = () => { const k = rt.handOver(); return { sesion: JSON.stringify({ ...rt.session, token: rt.session?.token ?? '' }), clave: k ? JSON.stringify(k) : '' }; };
  const given = useRef<ReturnType<typeof make>>(null); given.current ??= make();
  const cover = useRef(new Animated.Value(1)).current, update = availableUpdate();
  const open = useCallback(() => { given.current = make(); setState('abriendo'); cover.setValue(1); setTurn((n) => n + 1); }, [cover]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (state === 'lista') Animated.timing(cover, { toValue: 0, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [state, cover]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (state !== 'lista' || !ref.current) return false; ref.current.atras().then((done) => { if (!done) BackHandler.exitApp(); }, () => BackHandler.exitApp()); return true; });
    return () => sub.remove();
  }, [state]);
  // Volvió la conexión: abre sola.
  useEffect(() => { if (state !== 'sin-red') return; const t = setInterval(() => { if (link.up() === true) open(); }, 3_000); return () => clearInterval(t); }, [state, open]);
  // La página puede haber quedado a medio cargar.
  useEffect(() => { if (state !== 'abriendo') return; const t = setTimeout(() => setState('sin-red'), 30_000); return () => clearTimeout(t); }, [state, turn]);

  const heard = ({ tipo, dato }: { tipo: string; dato: string }) => {
    switch (tipo) {
      case 'lista': setState('lista'); return;
      case 'sin-red': case 'sin-visor': link.heard(false); setState('sin-red'); return;
      case 'caido': open(); return;
      case 'sesion': { const s = readSessionText<Session>(dato); if (s) void rt.panelSession(s.token ? s : { ...s, token: null }); return; }
      case 'salir': case 'vencida': void rt.panelSession(null, tipo === 'vencida').finally(refresh); return;
      case 'gps': void (async () => { await rt.refreshPhone(true); const n = needs(rt.recorder.phone).find((x) => x.tone === 'bad'); if (n) await resolveNeed(n.id); await ref.current?.revisar(); })().catch((e) => console.warn('gps', e)); return;
    }
  };
  return (
    <View style={{ flex: 1, backgroundColor: BG, paddingTop: i.top }}>
      <StatusBar style="dark" />
      {update && hide !== update.versionCode ? <View style={s.update}>
        <Icon name="actualizar" size={18} color="#fff" /><Text maxFontSizeMultiplier={1.2} style={{ flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' }}>Versión {update.versionName}</Text>
        <Pressable onPress={() => { void openUpdate(); }} accessibilityRole="button" style={s.go}><Text style={{ color: BRAND, fontSize: 14, fontWeight: '700' }}>Actualizar</Text></Pressable>
        <Pressable onPress={() => setHide(update.versionCode)} accessibilityRole="button" accessibilityLabel="Después" hitSlop={10} style={{ padding: 6 }}><Icon name="cerrar" size={16} color="#fff" /></Pressable>
      </View> : null}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingBottom: i.bottom }}>
        <Panel key={turn} ref={ref} style={{ flex: 1 }} url={`${API_URL}/`} sesion={given.current.sesion} clave={given.current.clave} onPanel={(e) => heard(e.nativeEvent)} />
      </KeyboardAvoidingView>
      <Animated.View pointerEvents={state === 'lista' ? 'none' : 'auto'} style={[StyleSheet.absoluteFill, { backgroundColor: BG, opacity: cover, alignItems: 'center', justifyContent: 'center', gap: 28, paddingHorizontal: 28 }]}>
        <Image source={require('../../assets/logo.png')} style={{ width: 158, height: 50 }} resizeMode="contain" fadeDuration={0} accessibilityLabel="ALAS FLEET" />
        {state === 'sin-red' ? <View style={{ width: '100%', maxWidth: 320, gap: 14 }}><Text style={{ textAlign: 'center', color: '#4A5B6C', fontSize: 16 }}>No disponible por el momento</Text><Button label="Reintentar" onPress={open} /></View> : null}
      </Animated.View>
    </View>
  );
}
const s = StyleSheet.create({
  update: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginVertical: 6, paddingLeft: 14, paddingRight: 8, minHeight: 44, borderRadius: 22, backgroundColor: BRAND },
  go: { minHeight: 32, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#fff', justifyContent: 'center' },
});
