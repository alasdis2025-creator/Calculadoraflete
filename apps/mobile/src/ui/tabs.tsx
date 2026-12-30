import { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from './art.ts';
import { Icon, useTheme } from './kit.tsx';
import type { TabName } from './kit.tsx';
import { Pop, Touch, useStill } from './motion.tsx';

/** Alto del menú de abajo, sin la franja del sistema. */
export const BAR = 62;
/** Lo que hace el botón del medio: uno solo para iniciar, cerrar y finalizar. */
export type Middle = 'iniciar' | 'cerrar' | 'finalizar';
const MIDDLE: Record<Middle, string> = { iniciar: 'Iniciar', cerrar: 'Cerrar', finalizar: 'Finalizar' };
const GAP = 84, MARK = 56;

function Tab({ icon, label, on, dot, width, onPress }: { width: number; icon: IconName; label: string; on: boolean; dot: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Touch onPress={onPress} depth={0.92} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={dot ? `${label}, hay algo para ver` : label} style={{ width, height: BAR, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      <View style={{ width: MARK, height: 32, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={23} color={on ? c.link : c.soft} />{dot ? <View style={{ position: 'absolute', top: 1, right: 11, width: 13, height: 13, borderRadius: 7, backgroundColor: c.danger, borderWidth: 2, borderColor: c.card }} /> : null}</View>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ color: on ? c.link : c.soft, fontSize: 11, lineHeight: 14, fontWeight: '600' }}>{label}</Text>
    </Touch>
  );
}

/** El menú de abajo, igual al de la web. */
export function TabBar({ at, middle, busy, trip, update, onTab, onMiddle }: { at: TabName; middle: Middle; busy: boolean; /** Con un viaje, el lugar de los camiones es para avisar un problema. */ trip: boolean; update: boolean; onTab: (t: TabName | 'camiones' | 'incidencia') => void; onMiddle: () => void }) {
  const c = useTheme(), i = useSafeAreaInsets(), quiet = useStill(), { width } = useWindowDimensions(), w = (width - GAP) / 4;
  const spot = at === 'inicio' ? 0 : at === 'historial' ? 1 : 3, x = spot * w + (spot > 1 ? GAP : 0) + (w - MARK) / 2, mark = useRef(new Animated.Value(x)).current;
  useEffect(() => { if (quiet) mark.setValue(x); else Animated.spring(mark, { toValue: x, useNativeDriver: true, speed: 14, bounciness: 7 }).start(); }, [x, mark, quiet]);
  const face = middle === 'finalizar' ? c.danger : middle === 'cerrar' ? c.okBg : c.primary, ink = middle === 'cerrar' ? c.link : '#FFFFFF';
  return (
    <View accessibilityRole="tablist" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: BAR + i.bottom, backgroundColor: c.card, boxShadow: '0 -8px 26px rgba(19,36,55,.14)' }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: width / 2 - 35, top: -22, width: 70, height: 70, borderRadius: 35, backgroundColor: c.card }} />
      <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 7, width: MARK, height: 32, borderRadius: 16, backgroundColor: c.okBg, transform: [{ translateX: mark }] }} />
      <View style={{ flexDirection: 'row' }}>
        <Tab icon="mapa" width={w} label="Mapa" on={at === 'inicio'} dot={false} onPress={() => onTab('inicio')} />
        <Tab icon="ruta" width={w} label="Viajes" on={at === 'historial'} dot={false} onPress={() => onTab('historial')} />
        <View style={{ width: GAP }} />
        {trip ? <Tab icon="alerta" width={w} label="Incidencia" on={false} dot={false} onPress={() => onTab('incidencia')} /> : <Tab icon="camion" width={w} label="Camiones" on={false} dot={false} onPress={() => onTab('camiones')} />}
        <Tab icon="ajustes" width={w} label="Ajustes" on={at === 'ajustes'} dot={update} onPress={() => onTab('ajustes')} />
      </View>
      <View style={{ position: 'absolute', left: (width - GAP) / 2, top: -15 }}><Touch onPress={onMiddle} disabled={busy} depth={0.92} accessibilityRole="button" accessibilityLabel={middle === 'cerrar' ? 'Cerrar' : `${MIDDLE[middle]} viaje`} accessibilityState={{ busy }} style={{ width: GAP, height: BAR + 15, alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: face, alignItems: 'center', justifyContent: 'center', ...(middle === 'cerrar' ? {} : { boxShadow: '0 8px 18px rgba(13,60,90,.34)' }) }}>
            {busy ? <ActivityIndicator color={ink} /> : <Pop key={middle}>{middle === 'iniciar' ? <View style={{ marginLeft: 5, width: 0, height: 0, borderTopWidth: 11, borderBottomWidth: 11, borderLeftWidth: 18, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: ink }} /> : <Icon name={middle === 'cerrar' ? 'cerrar' : 'bandera'} size={25} color={ink} />}</Pop>}
          </View>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ marginBottom: 6, color: middle === 'finalizar' ? c.bad : c.link, fontSize: 11, lineHeight: 14, fontWeight: '700' }}>{MIDDLE[middle]}</Text>
      </Touch></View>
    </View>
  );
}
