import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { play } from '../platform/sound.ts';
import { TRUCK_ART } from './art.ts';
import { Button, Icon, useApp, useTheme } from './kit.tsx';
import { useLink } from './link.tsx';
import { Bar, Pop, Rise, useStill } from './motion.tsx';

type Phase = 'ENVIANDO' | 'LISTO' | 'GUARDADO';
/** Al abrir, o cuando vuelve la conexión, primero salen los repartos que quedaron en el teléfono. En pleno viaje no aparece: van por detrás. */
export function Sending() {
  const { rt, refresh } = useApp(), up = useLink(), ready = up === true && !!rt.session?.token, mine = rt.session?.user.driverId ?? '', seen = useRef(false), total = useRef(0);
  const [phase, setPhase] = useState<Phase | null>(null), [left, setLeft] = useState(0), [skip, setSkip] = useState(false);
  // Una vez por cada vuelta de la conexión.
  useEffect(() => {
    if (up !== true) { seen.current = false; return; }
    if (!ready || seen.current) return;
    seen.current = true;
    const n = rt.store.activeTrip() ? 0 : rt.store.pendingCount(mine);
    if (n) { total.current = n; setLeft(n); setSkip(false); setPhase('ENVIANDO'); }
  }, [up, ready, mine, rt]);
  useEffect(() => {
    if (phase !== 'ENVIANDO') return;
    let before = rt.store.pendingCount(mine), moved = Date.now();
    void rt.sync({ force: true });
    const t = setInterval(() => {
      const n = rt.store.pendingCount(mine); setLeft(n);
      if (n < before) moved = Date.now(); before = n;
      if (!n) { play('enviado'); setPhase('LISTO'); refresh(); } else if (Date.now() - moved > 8_000) setPhase('GUARDADO');
    }, 350), s = setTimeout(() => setSkip(true), 6_000);
    return () => { clearInterval(t); clearTimeout(s); };
  }, [phase, mine, rt, refresh]);
  useEffect(() => { if (phase !== 'LISTO' && phase !== 'GUARDADO') return; const t = setTimeout(() => setPhase(null), 1_700); return () => clearTimeout(t); }, [phase]);
  return phase ? <Sheet phase={phase} done={total.current ? 1 - left / total.current : 0} onSkip={skip && phase === 'ENVIANDO' ? () => setPhase(null) : null} /> : null;
}

function Sheet({ phase, done, onSkip }: { phase: Phase; done: number; onSkip: (() => void) | null }) {
  const c = useTheme(), still = useStill(), v = useRef(new Animated.Value(0)).current, veil = useRef(new Animated.Value(0)).current, sending = phase === 'ENVIANDO';
  useEffect(() => { Animated.timing(veil, { toValue: 1, duration: still ? 0 : 320, useNativeDriver: true }).start(); }, [veil, still]);
  useEffect(() => {
    if (!sending || still) return;
    const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true })); a.start();
    return () => a.stop();
  }, [sending, still, v]);
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 50, elevation: 50, alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(16,33,56,.46)', opacity: veil }]} />
      <Rise by={34} style={{ width: '100%', maxWidth: 340, borderRadius: 30, backgroundColor: c.card, paddingHorizontal: 26, paddingTop: 24, paddingBottom: 26, boxShadow: c.shadow }}>
        <View style={{ height: 116, alignItems: 'center', justifyContent: 'center' }}>
          {sending ? <View style={{ width: 208, overflow: 'hidden', alignItems: 'center' }}>
            {/* El camión se mece apenas y la calle corre por debajo. */}
            <Animated.View style={{ transform: [{ translateY: v.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -1.5, 0, -1, 0] }) }] }}><Image source={TRUCK_ART.GRANDE} style={{ width: 188, height: 94 }} resizeMode="contain" fadeDuration={0} /></Animated.View>
            <Animated.View style={{ flexDirection: 'row', gap: 16, width: 280, marginTop: 6, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, -40] }) }] }}>{[0, 1, 2, 3, 4, 5, 6].map((i) => <View key={i} style={{ width: 24, height: 3, borderRadius: 2, backgroundColor: c.line }} />)}</Animated.View>
          </View> : <Pop key={phase}><View style={{ width: 68, height: 68, borderRadius: 34, backgroundColor: phase === 'LISTO' ? '#1F9D55' : c.primary, alignItems: 'center', justifyContent: 'center' }}><Icon name={phase === 'LISTO' ? 'check' : 'enviar'} size={34} color="#FFFFFF" /></View></Pop>}
        </View>
        <Text accessibilityRole="alert" maxFontSizeMultiplier={1.3} style={{ marginTop: 12, color: c.text, fontSize: 24, fontWeight: '300', textAlign: 'center' }}>{sending ? 'Enviando tus repartos' : phase === 'LISTO' ? 'Todo enviado' : 'Quedó guardado'}</Text>
        <Text maxFontSizeMultiplier={1.3} style={{ marginTop: 2, minHeight: 21, color: c.soft, fontSize: 15, textAlign: 'center' }}>{sending ? 'Un momento' : phase === 'LISTO' ? '' : 'Se envía solo'}</Text>
        <View style={{ marginTop: 18 }}><Bar value={sending ? Math.max(0.06, done) : phase === 'LISTO' ? 1 : done} color={c.link} track={c.tint} /></View>
        {onSkip ? <Rise by={10} style={{ marginTop: 18 }}><Button kind="plain" label="Seguir" onPress={onSkip} /></Rise> : null}
      </Rise>
    </View>
  );
}
