import { useEffect } from 'react';
import { Vibration } from 'react-native';
import { nextNeed } from '../domain/ready.ts';
import { resolveNeed } from '../platform/setup.ts';
import { ensureTracking } from '../platform/tracking.ts';
import { play } from '../platform/sound.ts';
import { Button, Card, Notice, useAction, useApp } from './kit.tsx';

/** En viaje: qué le falta al teléfono, con el botón que lo resuelve. */
export function Ready() {
  const { rt, refresh } = useApp(), need = nextNeed(rt.recorder.phone), [busy, run] = useAction();
  const alarm = need?.tone === 'bad' && rt.store.activeTrip() ? need.id : null;
  useEffect(() => { if (alarm) { Vibration.vibrate([0, 400, 200, 400]); play('urgente'); } }, [alarm]);
  if (!need) return null;
  return (
    <Card>
      <Notice tone={need.tone}>{need.text}</Notice>
      <Button label={need.action} busy={busy} onPress={() => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); })} />
    </Card>
  );
}
