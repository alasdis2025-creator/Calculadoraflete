import { useState } from 'react';
import { Linking } from 'react-native';
import { googleMapsUrl, wazeUrl } from '@alas/core/links';
import { destinationOf } from '../../domain/destination.ts';
import { checkEnd, parseOdometer } from '../../domain/odometer.ts';
import { fmtAccuracy, fmtAgo, fmtDateTime, fmtDuration, fmtKm, fmtOdo, fmtSpeed, NO_DATA } from '../../domain/format.ts';
import { currentFix, ensureTracking, lastStorageError, SOURCE, stopTracking } from '../../platform/tracking.ts';
import { Button, Card, confirm, Field, messageOf, Notice, Page, Row, Stat, Stats, T, useAction, useApp, useNow } from '../kit.tsx';
import type { Tone } from '../kit.tsx';
import { nameById, plateText } from '../../domain/truck.ts';
import { useCity } from '../city.ts';
import { nextNeed } from '../../domain/ready.ts';
import { Ready } from '../ready.tsx';

const GPS: Record<string, [string, Tone]> = { OK: ['Con señal', 'ok'], IMPRECISO: ['Señal débil', 'warn'], SIN_SENAL: ['Sin señal', 'bad'], DESCONOCIDO: ['Buscando', 'warn'] };

export function ActiveTrip() {
  const { rt, go, refresh } = useApp(), now = useNow(1000);
  const [busy, run] = useAction();
  const trip = rt.store.activeTrip();
  const at = trip ? rt.store.lastPoint(trip.id) : null, city = useCity(at);
  if (!trip) return <Page title="Viaje"><T>Sin viaje en curso.</T></Page>;
  const { phone, lastFix, lastFixAt } = rt.recorder, sync = rt.engine.state(), pending = rt.store.pendingCount(trip.driver_id);
  const gps = GPS[rt.recorder.gpsState()]!, fresh = lastFixAt !== null && now - lastFixAt < 30_000;
  const saved = at, name = nameById(rt.bootstrap()?.trucks, trip.truck_id, trip.plate), to = destinationOf(trip, rt.bootstrap());
  return (
    <Page title={name} footer={<>
      <Button label="Finalizar viaje" onPress={() => go({ name: 'finalizar' })} />
      <Button kind="plain" label="Informar incidencia" onPress={() => go({ name: 'incidencia' })} />
    </>}>
      {lastStorageError ? <Notice tone="bad">{/full/i.test(lastStorageError) ? 'Viaje sin guardar. Liberá espacio.' : 'Viaje sin guardar. Avisá a la oficina.'}</Notice> : null}
      <Ready quiet />
      {rt.recorder.gpsState() === 'SIN_SENAL' && nextNeed(phone)?.tone !== 'bad' ? <Notice tone="bad">{lastFixAt === null ? 'Sin señal de GPS. Buscando.' : `Sin señal de GPS. Última ${fmtAgo(lastFixAt, now)}.`}</Notice> : null}
      {!rt.session?.token ? <Button kind="plain" label="Sesión vencida. Entrar" onPress={() => go({ name: 'sesion' })} /> : null}
      <Card>
        <Stats>
          <Stat hero label={trip.adopted ? 'Recorrido, este teléfono' : 'Recorrido'} value={saved ? fmtKm(trip.distance_m) : NO_DATA} />
          <Stat label="En viaje" value={fmtDuration(now - trip.started_ms)} />
          <Stat label="Velocidad" value={fresh ? fmtSpeed(lastFix?.speedMps ?? null) : NO_DATA} />
          <Stat label="Sin enviar" value={String(pending)} tone={pending ? 'warn' : 'ok'} />
        </Stats>
      </Card>
      <Button label="Ver recorrido en vivo" onPress={() => go({ name: 'recorrido', tripId: trip.id })} />
      <Card>
        <Row label="GPS" value={gps[0]} tone={gps[1]} />
        <Row label="Precisión" value={fresh ? fmtAccuracy(lastFix?.accuracyM ?? null) : NO_DATA} />
        <Row label="Último punto" value={saved ? fmtAgo(saved.t_ms, now) : NO_DATA} />
        <Row label="Internet" value={phone.online === null ? NO_DATA : phone.online ? 'Conectado' : 'Sin conexión'} tone={phone.online ? 'ok' : phone.online === false ? 'warn' : 'none'} />
        <Row label="Último envío" value={fmtAgo(sync.lastContactMs, now)} />
        {sync.lastError && phone.online !== false ? <T tone="warn">{sync.lastError}</T> : null}
        {Math.abs(sync.clockSkewS ?? 0) > 120 ? <T tone="warn">Hora incorrecta. Activá la automática.</T> : null}
      </Card>
      <Card>
        {name === trip.plate ? null : <Row label="Chapa" value={plateText(trip.plate)} />}
        {city ? <Row label="Ciudad actual" value={city} /> : null}
        <Row label="Destino" value={trip.destination ?? NO_DATA} />
        <Row label="Salida" value={fmtDateTime(trip.started_ms)} />
        {trip.odometer_start_km ? <Row label="Odómetro" value={fmtOdo(trip.odometer_start_km)} /> : null}
      </Card>
      {to ? <>
        <Button kind="plain" label="Ir con Google Maps" onPress={() => run(async () => { await Linking.openURL(googleMapsUrl(to)); })} />
        <Button kind="plain" label="Ir con Waze" onPress={() => run(async () => { await Linking.openURL(wazeUrl(to)); })} />
      </> : null}
      <Button kind="plain" label="Enviar ahora" busy={busy} onPress={() => run(async () => { await ensureTracking(rt); await rt.sync({ force: true }); refresh(); })} />
    </Page>
  );
}

const PRESETS = ['Desperfecto', 'Accidente', 'Ruta cortada', 'Demora carga/descarga', 'Control en ruta'];
export function Incident() {
  const { rt, back } = useApp();
  const [kind, setKind] = useState<string | null>(null), [note, setNote] = useState('');
  const [busy, run] = useAction();
  const trip = rt.store.activeTrip();
  if (!trip) return <Page title="Incidencia"><T>Sin viaje en curso.</T></Page>;
  const save = () => run(() => {
    // Con motivo es una incidencia; solo texto es una observación.
    rt.store.addEvent(trip.id, kind ? 'INCIDENCIA' : 'OBSERVACION', [kind, note.trim()].filter(Boolean).join(': '));
    void rt.sync({ force: true });
    back();
  });
  return (
    <Page title="Incidencia" footer={<Button label="Guardar incidencia" busy={busy} disabled={!kind && !note.trim()} onPress={save} />}>
      <Notice tone="warn">Solo con el camión parado.</Notice>
      {PRESETS.map((p) => <Card key={p} selected={kind === p} onPress={() => setKind(kind === p ? null : p)}><T bold>{p}</T></Card>)}
      <Field label="Detalle" value={note} onChangeText={setNote} multiline maxLength={1900} />
    </Page>
  );
}

export function FinishTrip() {
  const { rt, home, go } = useApp();
  const [odo, setOdo] = useState(''), [notes, setNotes] = useState('');
  const [busy, run] = useAction();
  const trip = rt.store.activeTrip(), asks = rt.usesOdometer() && !!trip?.odometer_start_km /* si salió solo con GPS, termina solo con GPS */, km = asks ? parseOdometer(odo) : null;
  if (!trip) return <Page title="Finalizar viaje"><T>Sin viaje en curso.</T></Page>;

  const finish = () => run(async () => {
    if (asks && km === null) return;
    const check = km === null ? null : checkEnd(km, trip.odometer_start_km, trip.distance_m);
    if (!(await confirm('¿Finalizar viaje?', `${check && km !== null ? `Odómetro: ${fmtOdo(km)}. ${check.warnings.length ? `${check.warnings.join(' ')} ` : ''}` : `Recorrido: ${rt.store.lastPoint(trip.id) ? fmtKm(trip.distance_m) : 'sin GPS'}. `}No se puede cambiar.`, 'Finalizar'))) return;
    const last = await currentFix(8000);
    if (last) try { rt.recorder.record([last], { source: SOURCE }); } catch (e) { console.warn('última posición', e); }
    rt.store.distanceM(trip.id);
    rt.store.finishTrip(trip.id, km, notes);
    // Ya está finalizado y guardado; apagar el GPS se reintenta solo si falla acá.
    try { await stopTracking(); } catch (e) { console.warn(messageOf(e)); }
    void rt.sync({ force: true });
    home(); go({ name: 'recorrido', tripId: trip.id });
  });
  return (
    <Page title="Finalizar viaje" footer={<Button label="Finalizar viaje" busy={busy} disabled={asks && km === null} onPress={finish} />}>
      <Card>
        {asks ? <Row label="Salida" value={fmtOdo(trip.odometer_start_km)} /> : <Row label="Tiempo" value={fmtDuration(Date.now() - trip.started_ms)} />}
        <Row label={asks ? 'GPS' : 'Recorrido'} value={rt.store.lastPoint(trip.id) ? fmtKm(trip.distance_m) : NO_DATA} />
      </Card>
      {asks ? <Field label="Odómetro (km)" value={odo} onChangeText={setOdo} keyboardType="decimal-pad"
        hint={odo && km === null ? 'Número no válido. Ej.: 123456' : km !== null ? `= ${fmtOdo(km)}` : undefined} /> : null}
      <Field label="Observaciones" value={notes} onChangeText={setNotes} multiline maxLength={2000} />
    </Page>
  );
}
