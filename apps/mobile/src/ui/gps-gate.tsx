import { useEffect, useRef } from 'react';
import { AppState, BackHandler, Platform, Text, Vibration, View } from 'react-native';
import { gateText } from '../domain/start-gate.ts';
import type { Gate } from '../domain/start-gate.ts';
import { Button, Page, useTheme } from './kit.tsx';

/** Antes de salir: sin GPS no arranca. Al volver de los ajustes del teléfono se revisa solo. */
export function GpsGate({ gate, busy, onFix, onCheck, onAnyway, onCancel }: { gate: Gate; busy: boolean; /** Lleva a resolverlo y sigue. */ onFix: () => void; onCheck: () => void; onAnyway: () => void; onCancel: () => void }) {
  const c = useTheme(), text = gateText(gate, Platform.OS === 'ios'), weak = gate === 'SENAL', tone = weak ? c.warn : c.bad, now = useRef({ onCheck, onCancel });
  now.current = { onCheck, onCancel: () => { if (!busy) onCancel(); } }; // mientras revisa, "atrás" no cancela: el viaje podría estar saliendo
  useEffect(() => {
    const a = AppState.addEventListener('change', (st) => { if (st === 'active') now.current.onCheck(); });
    const b = BackHandler.addEventListener('hardwareBackPress', () => { now.current.onCancel(); return true; });
    return () => { a.remove(); b.remove(); };
  }, []);
  useEffect(() => { Vibration.vibrate([0, 200, 120, 200]); }, [gate]);
  return (
    <Page title="Iniciar viaje" back={false} footer={<>
      <Button label={text.action} busy={busy} onPress={weak ? onCheck : onFix} />
      {weak ? <Button kind="plain" label="Iniciar igual" disabled={busy} onPress={onAnyway} /> : null}
      <Button kind="plain" label="Volver" disabled={busy} onPress={onCancel} />
    </>}>
      <View accessibilityRole="alert" style={{ alignItems: 'center', paddingVertical: 48, gap: 14 }}>
        <View style={{ width: 128, height: 128, borderRadius: 64, alignItems: 'center', justifyContent: 'center', backgroundColor: weak ? c.warnBg : c.badBg }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, borderWidth: 6, borderColor: tone, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: tone }} /></View>
        </View>
        <Text style={{ color: c.text, fontSize: 28, fontWeight: '800', textAlign: 'center' }}>{text.title}</Text>
        {text.how ? <Text style={{ color: c.soft, fontSize: 18, lineHeight: 25, textAlign: 'center' }}>{text.how}</Text> : null}
      </View>
    </Page>
  );
}
