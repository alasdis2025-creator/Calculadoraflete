import { Image, Text, View } from 'react-native';
import { fmtDateTime, fmtDuration, fmtKm, fmtOdo, NO_DATA } from '../../domain/format.ts';
import { nameById, sizeOf } from '../../domain/truck.ts';
import { TRUCK_ART } from '../art.ts';
import { Badge, Button, Card, Icon, Notice, Page, T, useAction, useApp, useTheme } from '../kit.tsx';

export function History() {
  const { rt, go, home } = useApp(), c = useTheme();
  const trucks = rt.bootstrap()?.trucks, trips = rt.store.trips(rt.session?.user.driverId ?? '');
  const waiting = new Set(rt.store.db.all<{ id: string }>(`SELECT id FROM trips WHERE sync <> 1 UNION SELECT trip_id FROM points WHERE sync <> 1 UNION SELECT trip_id FROM events WHERE sync <> 1 UNION SELECT trip_id FROM finishes WHERE sync <> 1`).map((r) => r.id));
  return (
    <Page title="Viajes" tab>
      {trips.length ? trips.map((t) => { const late = !t.active && waiting.has(t.id); return (
        <Card key={t.id} onPress={() => (t.active ? home() : go({ name: 'recorrido', tripId: t.id }))}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Image source={TRUCK_ART[sizeOf(trucks?.find((k) => k.id === t.truck_id))]} style={{ width: 84, height: 42 }} resizeMode="contain" fadeDuration={0} />
            <View style={{ flex: 1 }}><T bold>{nameById(trucks, t.truck_id, t.plate)}</T><T soft>{fmtDateTime(t.started_ms)}</T></View>
            <Icon name={t.active ? 'ubicacion' : late ? 'enviar' : 'check'} size={22} color={late ? c.warn : c.link} />
          </View>
          {t.origin || t.destination ? <T>{t.origin ?? NO_DATA} → {t.destination ?? NO_DATA}</T> : null}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <Text maxFontSizeMultiplier={1.3} style={{ color: c.text, fontSize: 25, fontWeight: '300', fontVariant: ['tabular-nums'] }}>{t.last_seq ? fmtKm(t.distance_m) : NO_DATA}</Text>
            <View style={{ flexShrink: 1 }}><T soft tone={late ? 'warn' : undefined}>{t.finished_ms === null ? 'En curso' : fmtDuration(t.finished_ms - t.started_ms)}{late ? ' · Sin enviar' : ''}</T></View>
          </View>
          {t.odometer_end_km === null ? null : <T soft>Odómetro: {fmtOdo(Math.round((t.odometer_end_km - t.odometer_start_km) * 10) / 10)}</T>}
        </Card>); }) : <Empty icon="historial" text="Sin viajes todavía" />}
    </Page>
  );
}
const Empty = ({ icon, text }: { icon: 'historial' | 'check'; text: string }) => <View style={{ alignItems: 'center', gap: 14, paddingVertical: 70 }}><Badge name={icon} size={84} /><T soft>{text}</T></View>;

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
    <Page title="Envíos rechazados" footer={groups.size ? <Button icon="enviar" label="Reenviar todo" busy={busy} onPress={() => run(async () => { rt.store.retryRejected(); await rt.sync({ force: true }); refresh(); })} /> : undefined}>
      {groups.size ? <Notice tone="warn">Guardados. Avisá a la oficina.</Notice> : <Empty icon="check" text="Sin rechazos" />}
      {[...groups].map(([k, g]) => <Card key={k}><T bold>{g.what}{g.n > 1 ? ` (${g.n})` : ''} · {g.plate}</T><T soft>{g.message}</T></Card>)}
    </Page>
  );
}
