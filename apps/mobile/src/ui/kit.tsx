import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, Easing, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import type { PressableProps, StyleProp, TextInputProps, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppError } from '../data/error.ts';
import type { Runtime } from '../platform/runtime.ts';

const light = { bg: '#F4F7F9', card: '#FFFFFF', text: '#132437', soft: '#4A5B6C', line: '#C9D3DB', primary: '#0D5B83', link: '#0D5B83', onPrimary: '#FFFFFF', ok: '#1B6E3C', warn: '#8A4B00', bad: '#A61B1B', okBg: '#E2F3E8', warnBg: '#FDEFD9', badBg: '#FBE4E4' };
const dark: typeof light = { bg: '#0B141D', card: '#132437', text: '#F2F6F9', soft: '#B4C2CE', line: '#33485C', primary: '#0D5B83', link: '#8CCBEB', onPrimary: '#FFFFFF', ok: '#7FDDA0', warn: '#FFC47A', bad: '#FF9C9C', okBg: '#12351F', warnBg: '#3B2A10', badBg: '#421818' };
export type Tone = 'ok' | 'warn' | 'bad' | 'none';
export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);

export type Screen = { name: 'inicio' | 'nuevo' | 'viaje' | 'incidencia' | 'finalizar' | 'historial' | 'ajustes' | 'mapas' | 'problemas' | 'sesion' } | { name: 'recorrido'; tripId: string };
export interface AppCtx { rt: Runtime; go(s: Screen): void; back(): void; home(): void; /** Vuelve a leer la sesión y el estado general. */ refresh(): void }
export const Ctx = createContext<AppCtx | null>(null);
export const useApp = (): AppCtx => useContext(Ctx)!;

/** Vuelve a dibujar cada `ms`: el estado vive en la base, la pantalla solo lo lee. Con la app oculta no gasta batería. */
export function useNow(ms: number): number {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    const turn = () => { clearInterval(t); if (AppState.currentState !== 'background') { set(Date.now()); t = setInterval(() => set(Date.now()), ms); } };
    turn();
    const sub = AppState.addEventListener('change', turn);
    return () => { clearInterval(t); sub.remove(); };
  }, [ms]);
  return now;
}

/** Los mensajes técnicos van a la consola, no al conductor. */
export function messageOf(e: unknown): string {
  if (e instanceof AppError) return e.message;
  console.warn(e);
  return 'Algo falló. Probá de nuevo.';
}

/** Protección contra doble toque: mientras una acción corre, las demás se ignoran. El ref evita la ventana entre dos toques del mismo cuadro. */
export function useAction(): [busy: boolean, run: (fn: () => Promise<void> | void) => void] {
  const lock = useRef(false), alive = useRef(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = useCallback((fn: () => Promise<void> | void) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    void (async () => { try { await fn(); } catch (e) { Alert.alert('No se pudo', messageOf(e)); } finally { lock.current = false; if (alive.current) setBusy(false); } })();
  }, []);
  return [busy, run];
}

export const confirm = (title: string, message: string, yes: string): Promise<boolean> => new Promise((r) => {
  Alert.alert(title, message, [{ text: 'Volver', style: 'cancel', onPress: () => r(false) }, { text: yes, onPress: () => r(true) }], { cancelable: true, onDismiss: () => r(false) });
});

let still = false;
AccessibilityInfo.isReduceMotionEnabled().then((v) => { still = v; }, () => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => { still = v; });
/** Una pantalla que entra: desde la derecha al avanzar, desde la izquierda al volver. Lo mueve el teléfono, sin pasar por la app. */
export function Enter({ from, children }: { from: number; children: ReactNode }) {
  const v = useRef(new Animated.Value(still || !from ? 1 : 0)).current;
  useEffect(() => { Animated.timing(v, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [v]);
  return <Animated.View style={{ flex: 1, opacity: v, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [36 * from, 0] }) }] }}>{children}</Animated.View>;
}
/** Se hunde un poco mientras se lo toca. */
export function Touch({ style, children, depth = 0.97, ...p }: Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children: ReactNode; depth?: number }) {
  const v = useRef(new Animated.Value(1)).current, to = (toValue: number) => { if (!still) Animated.spring(v, { toValue, useNativeDriver: true, speed: 40, bounciness: toValue === 1 ? 8 : 0 }).start(); };
  return <Pressable {...p} onPressIn={() => to(depth)} onPressOut={() => to(1)}><Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View></Pressable>;
}

export function Page({ title, children, footer, back = true }: { title: string; children: ReactNode; footer?: ReactNode; back?: boolean }) {
  const c = useTheme(), i = useSafeAreaInsets(), app = useContext(Ctx);
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg, paddingTop: i.top }}>
      <View style={s.header}>
        {back && app ? <Pressable onPress={app.back} style={s.back} accessibilityRole="button" accessibilityLabel="Volver"><Text style={{ color: c.link, fontSize: 18, fontWeight: '600' }}>Volver</Text></Pressable> : null}
        <Text style={{ color: c.text, fontSize: 24, fontWeight: '700', flexShrink: 1 }} accessibilityRole="header">{title}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: footer ? 16 : i.bottom + 24 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      {footer ? <View style={{ padding: 16, paddingBottom: i.bottom + 16, gap: 10, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card }}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

export function Button({ label, onPress, kind = 'primary', busy, disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'plain' | 'danger'; busy?: boolean; disabled?: boolean }) {
  const c = useTheme(), off = busy || disabled;
  const bg = kind === 'primary' ? c.primary : kind === 'danger' ? '#A61B1B' : 'transparent', fg = kind === 'plain' ? c.link : '#FFFFFF';
  return (
    <Touch onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={[s.button, { backgroundColor: bg, borderColor: kind === 'plain' ? c.link : bg, opacity: off ? 0.55 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : null}
      <Text style={{ color: fg, fontSize: 19, fontWeight: '700', textAlign: 'center', flexShrink: 1 }}>{label}</Text>
    </Touch>
  );
}

export function Card({ children, onPress, selected }: { children: ReactNode; onPress?: () => void; selected?: boolean }) {
  const c = useTheme(), style = [s.card, { backgroundColor: c.card, borderColor: selected ? c.link : c.line, borderWidth: selected ? 3 : 1 }];
  return onPress ? <Touch depth={0.985} onPress={onPress} style={style} accessibilityRole="button" accessibilityState={{ selected: !!selected }}>{children}</Touch> : <View style={style}>{children}</View>;
}
export function T({ children, soft, big, bold, tone }: { children: ReactNode; soft?: boolean; big?: boolean; bold?: boolean; tone?: Tone }) {
  const c = useTheme();
  return <Text style={{ color: tone && tone !== 'none' ? c[tone] : soft ? c.soft : c.text, fontSize: big ? 22 : 17, lineHeight: big ? 28 : 24, fontWeight: big || bold ? '700' : '400' }}>{children}</Text>;
}
export function Notice({ tone, children }: { tone: Exclude<Tone, 'none'>; children: ReactNode }) {
  const c = useTheme();
  return <View style={{ backgroundColor: c[`${tone}Bg`], borderRadius: 12, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }} accessibilityRole="alert"><View style={[s.badge, { backgroundColor: c[tone] }]}><Text style={{ color: c[`${tone}Bg`], fontSize: 17, fontWeight: '900' }}>{tone === 'ok' ? '✓' : '!'}</Text></View><Text style={{ color: c[tone], fontSize: 18, lineHeight: 24, fontWeight: '700', flex: 1 }}>{children}</Text></View>;
}
export function Row({ label, value, tone }: { label: string; value: string; tone?: Tone }) {
  const c = useTheme();
  return (
    <View style={s.row}><View style={{ flexShrink: 1 }}><T soft>{label}</T></View>
      <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {tone && tone !== 'none' ? <View style={[s.dot, { backgroundColor: c[tone] }]} /> : null}
        <View style={{ flexShrink: 1 }}><T bold tone={tone}>{value}</T></View>
      </View>
    </View>
  );
}
/** Número grande con su etiqueta: se lee de un vistazo. */
export function Stat({ label, value, hero, tone }: { label: string; value: string; hero?: boolean; tone?: Tone }) {
  const c = useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: hero ? '100%' : '28%' }} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: tone && tone !== 'none' ? c[tone] : c.text, fontSize: hero ? 48 : 24, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{value}</Text>
      <Text style={{ color: c.soft, fontSize: 16 }}>{label}</Text>
    </View>
  );
}
export const Stats = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>{children}</View>;
export function Field({ label, hint, ...p }: TextInputProps & { label: string; hint?: string }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T bold>{label}</T>
      <TextInput {...p} accessibilityLabel={label} placeholderTextColor={c.soft} style={[s.input, { color: c.text, borderColor: c.line, backgroundColor: c.card }, p.multiline ? { minHeight: 110, textAlignVertical: 'top' } : null]} />
      {hint ? <T soft>{hint}</T> : null}
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingVertical: 10, gap: 2, minHeight: 56, justifyContent: 'center' },
  back: { minHeight: 44, minWidth: 80, justifyContent: 'center' },
  button: { minHeight: 60, borderRadius: 14, borderWidth: 2, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 14, padding: 16, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, minHeight: 28 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  badge: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 58, borderWidth: 2, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 20 },
});
