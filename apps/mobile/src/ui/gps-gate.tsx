import { useEffect, useRef } from 'react';
import { AppState, BackHandler, Platform, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { gateText } from '../domain/start-gate.ts';
import type { Gate } from '../domain/start-gate.ts';
import { play } from '../platform/sound.ts';
import { Button, Icon, useTheme } from './kit.tsx';
import { Pop, Rise, Waves } from './motion.tsx';

/** Antes de salir: sin GPS no arranca. Al volver de los ajustes del teléfono se revisa solo. */
export function GpsGate({ gate, busy, onFix, onCheck, onAnyway, onCancel }: { gate: Gate; busy: boolean; /** Lleva a resolverlo y sigue. */ onFix: () => void; onCheck: () => void; onAnyway: () => void; onCancel: () => void }) {
  const c = useTheme(), i = useSafeAreaInsets(), text = gateText(gate, Platform.OS === 'ios'), weak = gate === 'SENAL', tone = weak ? c.warn : c.bad, now = useRef({ onCheck, onCancel });
  now.current = { onCheck, onCancel: () => { if (!busy) onCancel(); } }; // mientras revisa, "atrás" no cancela: el viaje podría estar saliendo
  useEffect(() => {
    const a = AppState.addEventListener('change', (st) => { if (st === 'active') now.current.onCheck(); });
    const b = BackHandler.addEventListener('hardwareBackPress', () => { now.current.onCancel(); return true; });
    return () => { a.remove(); b.remove(); };
  }, []);
  useEffect(() => { Vibration.vibrate([0, 200, 120, 200]); play('aviso'); }, [gate]);
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, paddingTop: i.top, paddingBottom: i.bottom + 16, paddingHorizontal: 20 }]}>
      <View accessibilityRole="alert" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <View style={{ width: 200, height: 200, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
          <Waves on size={150} rings={3} ms={2600} color={tone} />
          <Pop key={gate}><View style={{ width: 104, height: 104, borderRadius: 52, backgroundColor: weak ? c.warnBg : c.badBg, alignItems: 'center', justifyContent: 'center' }}><Icon name={gate === 'PERMISO' ? 'ubicacion' : gate === 'PRECISION' ? 'precisa' : 'gps'} size={48} color={tone} /></View></Pop>
        </View>
        <Rise key={`t${gate}`} at={1}><Text style={{ color: c.text, fontSize: 28, fontWeight: '300', textAlign: 'center' }}>{text.title}</Text></Rise>
        {text.how ? <Rise key={`h${gate}`} at={2}><Text style={{ color: c.soft, fontSize: 18, lineHeight: 25, textAlign: 'center' }}>{text.how}</Text></Rise> : null}
      </View>
      <View style={{ gap: 10 }}>
        <Button label={text.action} busy={busy} onPress={weak ? onCheck : onFix} />
        {weak ? <Button kind="plain" label="Iniciar igual" disabled={busy} onPress={onAnyway} /> : null}
        <Button kind="plain" label="Volver" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}
