import { useEffect } from 'react';
import { Vibration } from 'react-native';
import { nextNeed } from '../domain/ready.ts';
import { resolveNeed } from '../platform/setup.ts';
import { ensureTracking } from '../platform/tracking.ts';
import { Button, Card, Notice, Row, useAction, useApp } from './kit.tsx';

/** Siempre a la vista: qué le falta al teléfono, con el botón que lo resuelve. */
export function Ready({ quiet = false }: { /** No muestra nada si está todo bien. */ quiet?: boolean }) {
  const { rt, refresh } = useApp(), need = nextNeed(rt.recorder.phone), known = rt.recorder.phone.servicesOn !== null;
  const [busy, run] = useAction();
  const alarm = need?.tone === 'bad' && rt.store.activeTrip() ? need.id : null;
  useEffect(() => { if (alarm) Vibration.vibrate([0, 400, 200, 400]); }, [alarm]);
  if (!need) return quiet || !known ? null : <Card><Row label="GPS" value="Listo" tone="ok" /></Card>;
  return (
    <Card>
      <Notice tone={need.tone}>{need.text}</Notice>
      <Button label={need.action} busy={busy} onPress={() => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); })} />
    </Card>
  );
}
