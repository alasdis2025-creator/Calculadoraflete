import { useEffect, useRef } from 'react';
import { Animated, Text, Vibration, View } from 'react-native';
import { nextNeed } from '../domain/ready.ts';
import { resolveNeed } from '../platform/setup.ts';
import { ensureTracking } from '../platform/tracking.ts';
import { phoneGate } from '../domain/start-gate.ts';
import { Button, Card, Notice, useAction, useApp, useTheme } from './kit.tsx';

/** GPS listo para viajar: check azul. Si falta algo, `Ready` lo dice y lleva a activarlo. */
export function GpsOn() {
  const { rt } = useApp(), c = useTheme(), p = rt.recorder.phone, on = p.servicesOn === true && p.permission !== null && phoneGate(p) === null, v = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (on) Animated.spring(v, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 14 }).start(); else v.setValue(0); }, [on, v]);
  if (!on) return null;
  return (
    <Card>
      <View accessible accessibilityLabel="GPS activo" style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Animated.View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#1D8FD1', alignItems: 'center', justifyContent: 'center', transform: [{ scale: v }] }}><Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '900' }}>✓</Text></Animated.View>
        <Text style={{ color: c.text, fontSize: 19, fontWeight: '700' }}>GPS activo</Text>
      </View>
    </Card>
  );
}

/** Siempre a la vista: qué le falta al teléfono, con el botón que lo resuelve. */
export function Ready({ quiet = false }: { /** No muestra nada si está todo bien. */ quiet?: boolean }) {
  const { rt, refresh } = useApp(), need = nextNeed(rt.recorder.phone);
  const [busy, run] = useAction();
  const alarm = need?.tone === 'bad' && rt.store.activeTrip() ? need.id : null;
  useEffect(() => { if (alarm) Vibration.vibrate([0, 400, 200, 400]); }, [alarm]);
  if (!need) return quiet ? null : <GpsOn />;
  return (
    <Card>
      <Notice tone={need.tone}>{need.text}</Notice>
      <Button label={need.action} busy={busy} onPress={() => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); })} />
    </Card>
  );
}
