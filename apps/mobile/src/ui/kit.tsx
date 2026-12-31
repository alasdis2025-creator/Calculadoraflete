import { Children, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, AppState, Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import type { StyleProp, TextInputProps, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppError } from '../data/error.ts';
import type { ServerTrip } from '../platform/api.ts';
import type { Runtime } from '../platform/runtime.ts';
import { play } from '../platform/sound.ts';
import { ICONS } from './art.ts';
import type { IconName } from './art.ts';
import type { Destination } from './destination.tsx';
import { Rise, Touch } from './motion.tsx';

/** La misma gama lavanda de la web. Bien se dice en azul; ámbar y rojo quedan para lo que hay que atender. */
const light = { bg: '#E3E9F6', card: '#FFFFFF', tint: '#EEF2FB', text: '#132437', soft: '#4A5B6C', line: '#CBD5EA', primary: '#0D5B83', link: '#0D5B83', onPrimary: '#FFFFFF', danger: '#B42318', glow: '#1A7DAE', dangerGlow: '#D2402F', ok: '#0D5B83', warn: '#8A4B00', bad: '#A61B1B', okBg: '#DDE9F6', warnBg: '#FCEFD8', badBg: '#FBE4E4', shadow: '0px 8px 24px rgba(38, 64, 112, 0.14)' };
const dark: typeof light = { bg: '#14263F', card: '#1C3252', tint: '#243D62', text: '#EDF3FB', soft: '#B3C2D8', line: '#36507A', primary: '#1C76A6', link: '#7CC0E6', onPrimary: '#FFFFFF', danger: '#C2372B', glow: '#2484B5', dangerGlow: '#D9574A', ok: '#7CC0E6', warn: '#FFC47A', bad: '#FFA3A3', okBg: '#21466B', warnBg: '#453619', badBg: '#4B2530', shadow: '0px 8px 24px rgba(4, 10, 22, 0.45)' };
export type Theme = typeof light;
/** Relleno de los botones que mandan: el mismo color, con luz arriba. */
export const fill = (c: Theme, danger = false): ViewStyle => ({ backgroundColor: danger ? c.danger : c.primary, backgroundImage: `linear-gradient(180deg, ${danger ? c.dangerGlow : c.glow} 0%, ${danger ? c.danger : c.primary} 100%)` });
const lift = (danger = false) => ({ boxShadow: danger ? '0 8px 18px rgba(180,35,24,.26)' : '0 8px 18px rgba(13,91,131,.26)' });
export type Tone = 'ok' | 'warn' | 'bad' | 'none';
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);

export type Screen = { name: 'inicio' | 'incidencia' | 'finalizar' | 'historial' | 'ajustes' | 'mapas' | 'problemas' | 'sesion' } | { name: 'recorrido' | 'listo'; tripId: string };
/** Lo que ya se eligió para salir. Se conserva al ir a otra pantalla y volver. */
export interface Draft { truckId: string | null; to: Destination | null; planned: ServerTrip | null; odo: string }
/** Las pantallas que están en el menú de abajo. */
export type TabName = 'inicio' | 'historial' | 'ajustes';
/** Lo que el mapa le dice al menú de abajo. */
export interface BarState { middle: 'iniciar' | 'cerrar' | 'finalizar'; busy: boolean; hidden: boolean }
export interface AppCtx { rt: Runtime; draft: Draft; go(s: Screen): void; back(): void; home(): void; setBar(b: BarState): void; /** Lo que el mapa hace cuando se toca el menú. */ onBar: { current: ((what: 'medio' | 'camiones') => void) | null }; /** Vuelve a leer la sesión y el estado general. */ refresh(): void }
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
    void (async () => { try { await fn(); } catch (e) { play('error'); Alert.alert('No se pudo', messageOf(e)); } finally { lock.current = false; if (alive.current) setBusy(false); } })();
  }, []);
  return [busy, run];
}

export const confirm = (title: string, message: string, yes: string): Promise<boolean> => new Promise((r) => {
  Alert.alert(title, message, [{ text: 'Volver', style: 'cancel', onPress: () => r(false) }, { text: yes, onPress: () => r(true) }], { cancelable: true, onDismiss: () => r(false) });
});

export const Icon = ({ name, size = 24, color }: { name: IconName; size?: number; color: string }) => <Image source={ICONS[name]} style={{ width: size, height: size }} tintColor={color} resizeMode="contain" fadeDuration={0} />;
/** Ícono sobre un cuadrado suave: encabeza filas y avisos. */
export function Badge({ name, tone = 'none', size = 44 }: { name: IconName; tone?: Tone; size?: number }) {
  const c = useTheme();
  return <View style={{ width: size, height: size, borderRadius: size * 0.34, alignItems: 'center', justifyContent: 'center', backgroundColor: tone === 'none' ? c.tint : c[`${tone}Bg`] }}><Icon name={name} size={size * 0.5} color={tone === 'none' ? c.link : c[tone]} /></View>;
}
/** Botón redondo, también para flotar sobre el mapa. */
export function Round({ name, label, onPress, tone = 'none', size = 52, dot }: { name: IconName; label: string; onPress: () => void; tone?: Tone; size?: number; /** Hay algo que mirar ahí. */ dot?: boolean }) {
  const c = useTheme();
  return (
    <Touch onPress={onPress} depth={0.9} hitSlop={4} accessibilityRole="button" accessibilityLabel={label} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', boxShadow: c.shadow }}>
      <Icon name={name} size={size * 0.46} color={tone === 'none' ? c.link : c[tone]} />
      {dot ? <View style={{ position: 'absolute', top: 1, right: 1, width: 14, height: 14, borderRadius: 7, backgroundColor: c.warn, borderWidth: 2, borderColor: c.card }} /> : null}
    </Touch>
  );
}

/** Los bloques de una pantalla entran uno detrás de otro. */
export function Page({ title, children, footer, back = true, tab = false }: { title: string; children: ReactNode; footer?: ReactNode; back?: boolean; /** Está en el menú de abajo: sin volver, y le deja lugar. */ tab?: boolean }) {
  const c = useTheme(), i = useSafeAreaInsets(), app = useContext(Ctx);
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg, paddingTop: i.top }}>
      <View style={s.header}>
        {back && !tab && app ? <Round name="atras" label="Volver" size={48} onPress={app.back} /> : null}
        <Text maxFontSizeMultiplier={1.3} style={{ color: c.text, fontSize: 27, fontWeight: '300', flexShrink: 1 }} accessibilityRole="header">{title}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 12, paddingBottom: footer ? 20 : i.bottom + (tab ? 100 : 28) }} keyboardShouldPersistTaps="handled">{Children.toArray(children).map((x, n) => <Rise key={(x as { key?: string }).key ?? n} at={n}>{x}</Rise>)}</ScrollView>
      {footer ? <View style={[s.footer, { paddingBottom: i.bottom + 16, backgroundColor: c.card, boxShadow: c.shadow }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

export function Button({ label, onPress, kind = 'primary', busy, disabled, icon, style }: { label: string; onPress: () => void; kind?: 'primary' | 'plain' | 'danger'; busy?: boolean; disabled?: boolean; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  const c = useTheme(), off = busy || disabled;
  const fg = kind === 'plain' ? c.link : c.onPrimary;
  return (
    <Touch onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }} style={[s.button, kind === 'plain' ? { backgroundColor: c.tint } : [fill(c, kind === 'danger'), off ? null : lift(kind === 'danger')], { opacity: disabled && !busy ? 0.5 : 1 }, style]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={23} color={fg} /> : null}
      <Text maxFontSizeMultiplier={1.4} style={{ color: fg, fontSize: 18, fontWeight: '600', textAlign: 'center', flexShrink: 1 }}>{label}</Text>
    </Touch>
  );
}

export function Card({ children, onPress, selected, style }: { children: ReactNode; onPress?: () => void; selected?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useTheme(), box = [s.card, { backgroundColor: c.card, borderColor: selected ? c.link : c.card }, style];
  return onPress ? <Touch depth={0.985} onPress={onPress} style={box} accessibilityRole="button" accessibilityState={{ selected: !!selected }}>{children}</Touch> : <View style={box}>{children}</View>;
}
export function T({ children, soft, big, bold, tone }: { children: ReactNode; soft?: boolean; big?: boolean; bold?: boolean; tone?: Tone }) {
  const c = useTheme();
  return <Text style={{ color: tone && tone !== 'none' ? c[tone] : soft ? c.soft : c.text, fontSize: big ? 21 : 17, lineHeight: big ? 27 : 24, fontWeight: big || bold ? '600' : '400' }}>{children}</Text>;
}
export function Notice({ tone, children }: { tone: Exclude<Tone, 'none'>; children: ReactNode }) {
  const c = useTheme();
  return <View style={{ backgroundColor: c[`${tone}Bg`], borderRadius: 20, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }} accessibilityRole="alert"><Icon name={tone === 'ok' ? 'check' : 'alerta'} size={24} color={c[tone]} /><Text style={{ color: c[tone], fontSize: 17, lineHeight: 23, fontWeight: '600', flex: 1 }}>{children}</Text></View>;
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
/** Fila que se toca: ícono, nombre y adónde lleva. */
export function Item({ icon, label, note, tone, onPress, end, last }: { icon: IconName; label: string; note?: string | null; tone?: Tone; onPress?: () => void; end?: ReactNode; last?: boolean }) {
  const c = useTheme(), body = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 66, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderColor: c.tint }}>
    <Badge name={icon} tone={tone} />
    <View style={{ flex: 1 }}><T bold>{label}</T>{note ? <T soft>{note}</T> : null}</View>
    {end ?? (onPress ? <Icon name="derecha" size={22} color={c.soft} /> : null)}
  </View>;
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable> : body;
}
/** Número grande con su etiqueta: se lee de un vistazo. */
export function Stat({ label, value, tone, icon }: { label: string; value: string; tone?: Tone; icon?: IconName }) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, gap: 2 }} accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>{icon ? <Icon name={icon} size={16} color={c.soft} /> : null}<Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.soft, fontSize: 14, flexShrink: 1 }}>{label}</Text></View>
      <Text adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ color: tone && tone !== 'none' ? c[tone] : c.text, fontSize: 21, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}
export function Field({ label, hint, icon, inset, ...p }: TextInputProps & { label: string; hint?: string; icon?: IconName; /** Sobre un panel del mismo color. */ inset?: boolean }) {
  const c = useTheme(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: on ? c.link : c.soft, fontSize: 15, fontWeight: '500', marginLeft: 4 }}>{label}</Text>
      <View style={[s.input, { borderColor: on ? c.link : inset ? c.tint : c.card, backgroundColor: inset ? c.tint : c.card }]}>
        {icon ? <Icon name={icon} size={22} color={on ? c.link : c.soft} /> : null}
        <TextInput {...p} onFocus={(e) => { setOn(true); p.onFocus?.(e); }} onBlur={(e) => { setOn(false); p.onBlur?.(e); }} accessibilityLabel={label} placeholderTextColor={c.soft} selectionColor={c.link} cursorColor={c.link} style={[{ flex: 1, color: c.text, fontSize: 19, paddingVertical: 12, minHeight: 54 }, p.multiline ? { minHeight: 110, textAlignVertical: 'top' } : null]} />
      </View>
      {hint ? <T soft>{hint}</T> : null}
    </View>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingVertical: 12, minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14 },
  footer: { padding: 16, gap: 10, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  button: { minHeight: 58, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 24, borderWidth: 2, padding: 16, gap: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, minHeight: 30 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  input: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 2, borderRadius: 18, paddingHorizontal: 14 },
});
