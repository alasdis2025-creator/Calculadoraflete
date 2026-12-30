import { useEffect } from 'react';
import { fmtAgo, fmtDateTime, fmtKm, NO_DATA } from '../../domain/format.ts';
import { nameById, truckNote, truckTitle } from '../../domain/truck.ts';
import { availableUpdate, openUpdate } from '../../platform/update.ts';
import { Button, Card, confirm, Notice, Page, Row, Stat, Stats, T, useAction, useApp, useNow } from '../kit.tsx';
import { Ready } from '../ready.tsx';

export function Home() {
  const { rt, go, refresh } = useApp(), now = useNow(2000);
  const [busy, run] = useAction();
  const boot = rt.bootstrap(), trip = rt.store.activeTrip(), foreign = rt.foreignTrip(), rejected = rt.store.rejected(1).length;
  const mine = rt.session?.user.driverId ?? '', pending = rt.store.pendingCount(mine), others = rt.store.pendingCount() - pending, update = availableUpdate();
  useEffect(() => { rt.refreshBootstrap().then(refresh, () => {}); }, [rt, refresh]);

  return (
    <Page title={rt.session?.user.fullName ?? ''} back={false} footer={trip
      ? <Button label="Ver viaje" onPress={() => go({ name: 'viaje' })} />
      : <Button label="Iniciar viaje" disabled={!!foreign} onPress={() => go({ name: 'nuevo' })} />}>
      <Ready />
      {trip ? (
        <Card onPress={() => go({ name: 'viaje' })}>
          <Row label="En viaje" value={nameById(boot?.trucks, trip.truck_id, trip.plate)} tone="ok" />
          <Stats><Stat hero label="Recorrido" value={trip.last_seq ? fmtKm(trip.distance_m) : NO_DATA} /></Stats>
        </Card>
      ) : null}
      {foreign ? (
        <Card>
          <T bold>Viaje abierto en otro teléfono</T>
          <T>{truckTitle(foreign)} · {fmtDateTime(foreign.startedAt ? Date.parse(foreign.startedAt) : null)}</T>
          <Button label="Continuar acá" busy={busy} onPress={() => run(async () => {
            if (await confirm('¿Continuar acá?', 'Solo si el otro teléfono ya no registra.', 'Continuar')) { rt.adopt(foreign); go({ name: 'viaje' }); }
          })} />
        </Card>
      ) : null}
      {/* Instalar cierra la app: en viaje no se ofrece. */}
      {update && !trip && !foreign ? (
        <Card>
          <Row label="Versión nueva" value={update.versionName} tone="ok" />
          {update.notes ? <T soft>{update.notes}</T> : null}
          <Button label="Actualizar" busy={busy} onPress={() => run(async () => { await openUpdate(); })} />
        </Card>
      ) : null}
      {rejected ? <Card onPress={() => go({ name: 'problemas' })}><Row label="Envíos" value="Rechazados" tone="bad" /></Card> : null}
      <Card>
        <Row label="Sin enviar" value={String(pending)} tone={pending ? 'warn' : 'ok'} />
        <Row label="Último envío" value={fmtAgo(rt.engine.state().lastContactMs, now)} />
        {others > 0 ? <Row label="De otro conductor" value={String(others)} tone="warn" /> : null}
      </Card>
      {boot ? boot.trucks.length ? <Card>{boot.trucks.map((k) => <Row key={k.id} label={truckNote(k) || 'Camión'} value={truckTitle(k)} />)}</Card>
        : <Notice tone="warn">Sin camión asignado. Avisá a la oficina.</Notice> : <Notice tone="warn">Conectate para ver tus camiones.</Notice>}
      <Button kind="plain" label="Historial" onPress={() => go({ name: 'historial' })} />
      <Button kind="plain" label="Ajustes" onPress={() => go({ name: 'ajustes' })} />
    </Page>
  );
}
