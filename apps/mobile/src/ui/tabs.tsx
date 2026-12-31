import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from './art.ts';
import { fill, Icon, useTheme } from './kit.tsx';
import type { TabName } from './kit.tsx';
import { LinkDot } from './link.tsx';
import { Hop, Touch, Turn, useStill, Waves } from './motion.tsx';

/** Alto del menú de abajo, sin la franja del sistema. */
export const BAR = 62;
/** Lo que hace el botón del medio: uno solo para iniciar, cerrar y finalizar. */
export type Middle = 'iniciar' | 'cerrar' | 'finalizar';
const MIDDLE: Record<Middle, string> = { iniciar: 'Iniciar', cerrar: 'Cerrar', finalizar: 'Finalizar' };
const GAP = 84, MARK = 56;

function Tab({ icon, label, on, dot, width, pitch, link, onPress }: { width: number; pitch: number; /** Lleva el puntito del servidor. */ link?: boolean; icon: IconName; label: string; on: boolean; dot: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Touch onPress={onPress} pitch={pitch} depth={0.92} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={dot ? `${label}, hay algo para ver` : label} style={{ width, height: BAR, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      <View style={{ width: MARK, height: 32, alignItems: 'center', justifyContent: 'center' }}><Hop on={on}><Icon name={icon} size={23} color={on ? c.link : c.soft} /></Hop>{link && !dot ? <LinkDot style={{ position: 'absolute', top: 2, right: 11 }} /> : null}{dot ? <View style={{ position: 'absolute', top: 1, right: 11, width: 13, height: 13, borderRadius: 7, backgroundColor: c.danger, borderWidth: 2, borderColor: c.card }} /> : null}</View>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ color: on ? c.link : c.soft, fontSize: 11, lineHeight: 14, fontWeight: on ? '700' : '500' }}>{label}</Text>
    </Touch>
  );
}

/** El menú de abajo, igual al de la web. */
export function TabBar({ at, middle, busy, trip, update, onTab, onMiddle }: { at: TabName; middle: Middle; busy: boolean; /** Con un viaje, el lugar de los camiones es para avisar un problema. */ trip: boolean; update: boolean; onTab: (t: TabName | 'camiones' | 'incidencia') => void; onMiddle: () => void }) {
  const c = useTheme(), i = useSafeAreaInsets(), quiet = useStill(), { width } = useWindowDimensions(), w = (width - GAP) / 4;
  const spot = at === 'inicio' ? 0 : at === 'historial' ? 1 : 3, x = spot * w + (spot > 1 ? GAP : 0) + (w - MARK) / 2, mark = useRef(new Animated.Value(x)).current, pull = useRef(new Animated.Value(1)).current, placed = useRef(x);
  // La marca se estira al salir y se acomoda al llegar.
  useEffect(() => {
    if (placed.current === x) return;
    placed.current = x;
    if (quiet) { mark.setValue(x); return; }
    Animated.parallel([Animated.spring(mark, { toValue: x, useNativeDriver: true, speed: 13, bounciness: 7 }), Animated.sequence([Animated.timing(pull, { toValue: 1.4, duration: 130, useNativeDriver: true }), Animated.spring(pull, { toValue: 1, useNativeDriver: true, speed: 12, bounciness: 10 })])]).start();
  }, [x, mark, pull, quiet]);
  // Unas ondas para mostrar por dónde se sale, y listo: no quedan gastando batería.
  const call = at === 'inicio' && middle === 'iniciar' && !busy, [waves, setWaves] = useState(false);
  useEffect(() => { setWaves(call); if (!call) return; const t = setTimeout(() => setWaves(false), 6600); return () => clearTimeout(t); }, [call]);
  const face = middle === 'cerrar' ? { backgroundColor: c.okBg } : { ...fill(c, middle === 'finalizar'), boxShadow: middle === 'finalizar' ? '0 10px 20px rgba(180,35,24,.36)' : '0 10px 20px rgba(13,60,90,.36)' }, ink = middle === 'cerrar' ? c.link : '#FFFFFF';
  return (
    <View accessibilityRole="tablist" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: BAR + i.bottom, backgroundColor: c.card, boxShadow: '0 -6px 24px rgba(19,36,55,.12)' }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: width / 2 - 37, top: -29, width: 74, height: 74, borderRadius: 37, backgroundColor: c.card }} />
      <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 7, width: MARK, height: 32, borderRadius: 16, backgroundColor: c.okBg, transform: [{ translateX: mark }, { scaleX: pull }] }} />
      <View style={{ flexDirection: 'row' }}>
        <Tab icon="mapa" pitch={1} width={w} label="Mapa" on={at === 'inicio'} dot={false} onPress={() => onTab('inicio')} />
        <Tab icon="ruta" pitch={1.122} width={w} label="Viajes" on={at === 'historial'} dot={false} onPress={() => onTab('historial')} />
        <View style={{ width: GAP }} />
        {trip ? <Tab icon="alerta" pitch={1.335} width={w} label="Incidencia" on={false} dot={false} onPress={() => onTab('incidencia')} /> : <Tab icon="camion" pitch={1.26} width={w} label="Camiones" on={false} dot={false} onPress={() => onTab('camiones')} />}
        <Tab icon="ajustes" link pitch={0.891} width={w} label="Ajustes" on={at === 'ajustes'} dot={update} onPress={() => onTab('ajustes')} />
      </View>
      <View style={{ position: 'absolute', left: (width - GAP) / 2, top: -23 }}><Touch onPress={onMiddle} disabled={busy} depth={0.9} accessibilityRole="button" accessibilityLabel={middle === 'cerrar' ? 'Cerrar' : `${MIDDLE[middle]} viaje`} accessibilityState={{ busy }} style={{ width: GAP, height: BAR + 23, alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ width: 62, height: 62, alignItems: 'center', justifyContent: 'center' }}>
            <Waves on={waves} size={62} color={c.link} />
            <View style={{ width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', ...face }}>
            {busy ? <ActivityIndicator color={ink} /> : <Turn key={middle}>{middle === 'iniciar' ? <View style={{ marginLeft: 5, width: 0, height: 0, borderTopWidth: 12, borderBottomWidth: 12, borderLeftWidth: 19, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: ink }} /> : <Icon name={middle === 'cerrar' ? 'cerrar' : 'bandera'} size={26} color={ink} />}</Turn>}
          </View></View>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ marginBottom: 6, color: middle === 'finalizar' ? c.bad : c.link, fontSize: 11, lineHeight: 14, fontWeight: '700' }}>{MIDDLE[middle]}</Text>
      </Touch></View>
    </View>
  );
}
