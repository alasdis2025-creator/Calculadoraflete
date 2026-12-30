import { fmtDateTime, fmtDuration, fmtKm, fmtOdo, NO_DATA } from '../../domain/format.ts';
import { nameById } from '../../domain/truck.ts';
import { Button, Card, Notice, Page, Row, T, useAction, useApp } from '../kit.tsx';

export function History() {
  const { rt, go } = useApp();
  const trucks = rt.bootstrap()?.trucks, trips = rt.store.trips(rt.session?.user.driverId ?? '');
  const waiting = new Set(rt.store.db.all<{ id: string }>(`SELECT id FROM trips WHERE sync <> 1 UNION SELECT trip_id FROM points WHERE sync <> 1 UNION SELECT trip_id FROM events WHERE sync <> 1 UNION SELECT trip_id FROM finishes WHERE sync <> 1`).map((r) => r.id));
  return (
    <Page title="Historial">
      {trips.length ? trips.map((t) => (
        <Card key={t.id} onPress={() => go({ name: 'recorrido', tripId: t.id })}>
          <T bold>{nameById(trucks, t.truck_id, t.plate)} · {fmtDateTime(t.started_ms)}</T>
          <T>{t.origin ?? NO_DATA} → {t.destination ?? NO_DATA}</T>
          <Row label="Recorrido" value={t.last_seq ? fmtKm(t.distance_m) : NO_DATA} />
          {t.odometer_end_km === null ? null : <Row label="Odómetro" value={fmtOdo(Math.round((t.odometer_end_km - t.odometer_start_km) * 10) / 10)} />}
          <Row label="Duración" value={t.finished_ms === null ? 'En curso' : fmtDuration(t.finished_ms - t.started_ms)} />
          <Row label="Envío" value={t.active ? 'En curso' : waiting.has(t.id) ? 'Sin enviar' : 'Enviado'} tone={!t.active && waiting.has(t.id) ? 'warn' : 'ok'} />
        </Card>)) : <T>Sin viajes todavía.</T>}
    </Page>
  );
}

const WHAT = { trips: 'Inicio', finishes: 'Fin', events: 'Eventos', points: 'Puntos GPS' } as const;
export function Problems() {
  const { rt, refresh } = useApp();
  const [busy, run] = useAction();
  const groups = new Map<string, { what: string; plate: string; message: string; n: number }>();
  for (const r of rt.store.rejected(5000)) {
    const k = `${r.table}|${r.trip_id}|${r.code}`, g = groups.get(k);
    if (g) g.n++; else groups.set(k, { what: WHAT[r.table], plate: r.plate, message: r.message, n: 1 });
  }
  return (
    <Page title="Envíos rechazados">
      {groups.size ? <>
        <Notice tone="warn">Guardados. Avisá a la oficina.</Notice>
        {[...groups].map(([k, g]) => <Card key={k}><T bold>{g.what}{g.n > 1 ? ` (${g.n})` : ''} · {g.plate}</T><T>{g.message}</T></Card>)}
        <Button label="Reenviar todo" busy={busy} onPress={() => run(async () => { rt.store.retryRejected(); await rt.sync({ force: true }); refresh(); })} />
      </> : <T>Sin rechazos.</T>}
    </Page>
  );
}
