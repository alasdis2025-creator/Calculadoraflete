import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkEnd, parseOdometer } from '../../domain/odometer.ts';
import { fmtDuration, fmtKm, fmtOdo, NO_DATA } from '../../domain/format.ts';
import { nameById, plateText, sizeOf } from '../../domain/truck.ts';
import { currentFix, SOURCE, stopTracking } from '../../platform/tracking.ts';
import type { IconName } from '../art.ts';
import { Badge, Button, Card, confirm, Field, Icon, messageOf, Notice, Page, Row, Stat, T, useAction, useApp, useTheme } from '../kit.tsx';
import { Pop, Rise, Touch, useCount, useStill, Waves } from '../motion.tsx';
import { TruckScene } from '../trucks.tsx';

const PRESETS: [string, IconName][] = [['Desperfecto', 'desperfecto'], ['Accidente', 'accidente'], ['Ruta cortada', 'corte'], ['Demora carga/descarga', 'demora'], ['Control en ruta', 'control']];
export function Incident() {
  const { rt, back } = useApp(), c = useTheme();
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
    <Page title="Incidencia" footer={<Button icon="check" label="Guardar incidencia" busy={busy} disabled={!kind && !note.trim()} onPress={save} />}>
      <Notice tone="warn">Solo con el camión parado.</Notice>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {PRESETS.map(([p, icon], n) => { const on = kind === p; return (
          <Rise key={p} at={n + 1} style={{ flexGrow: 1, flexBasis: '45%' }}><Touch onPress={() => setKind(on ? null : p)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ minHeight: 124, borderRadius: 24, borderWidth: 2, borderColor: on ? c.link : c.card, backgroundColor: on ? c.okBg : c.card, padding: 16, justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Badge name={icon} size={46} /><Pop on={on}><Icon name="check" size={24} color={c.link} /></Pop></View><T bold>{p}</T>
          </Touch></Rise>); })}
      </View>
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
    home(); go({ name: 'listo', tripId: trip.id });
  });
  const known = rt.bootstrap()?.trucks.find((k) => k.id === trip.truck_id), name = nameById(rt.bootstrap()?.trucks, trip.truck_id, trip.plate);
  return (
    <Page title="Finalizar viaje" footer={<Button kind="danger" icon="bandera" label={busy ? 'Guardando…' : 'Finalizar viaje'} busy={busy} disabled={asks && km === null} onPress={finish} />}>
      <Card>
        <View style={{ alignItems: 'center' }}><TruckScene size={sizeOf(known)} width={220} moving={false} /></View>
        <View style={{ alignItems: 'center' }}><T big>{name}</T>{name === trip.plate ? null : <T soft>{plateText(trip.plate)}</T>}</View>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}><Stat icon="ruta" label={asks ? 'GPS' : 'Recorrido'} value={rt.store.lastPoint(trip.id) ? fmtKm(trip.distance_m) : NO_DATA} /><Stat icon="reloj" label="Tiempo" value={fmtDuration(Date.now() - trip.started_ms)} /></View>
        {asks ? <Row label="Odómetro de salida" value={fmtOdo(trip.odometer_start_km)} /> : null}
      </Card>
      {asks ? <Field label="Odómetro (km)" value={odo} onChangeText={setOdo} keyboardType="decimal-pad"
        hint={odo && km === null ? 'Número no válido. Ej.: 123456' : km !== null ? `= ${fmtOdo(km)}` : undefined} /> : null}
      <Field label="Observaciones (opcional)" value={notes} onChangeText={setNotes} multiline maxLength={2000} />
    </Page>
  );
}

/** El cierre: el viaje ya está guardado en el teléfono, y dice si la oficina ya lo tiene. */
export function Done({ tripId }: { tripId: string }) {
  const { rt, home, go } = useApp(), c = useTheme(), i = useSafeAreaInsets(), quiet = useStill(), ring = useRef(new Animated.Value(quiet ? 1 : 0)).current, trip = rt.store.trip(tripId);
  const km = useCount(trip?.last_seq ? trip.distance_m : 0, 0), pending = rt.store.pendingCount(trip?.driver_id);
  useEffect(() => { if (!quiet) Animated.timing(ring, { toValue: 1, duration: 520, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }).start(); }, [ring, quiet]);
  const name = trip ? nameById(rt.bootstrap()?.trucks, trip.truck_id, trip.plate) : '';
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: i.top, paddingHorizontal: 20, paddingBottom: i.bottom + 16 }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <View style={{ width: 170, height: 170, alignItems: 'center', justifyContent: 'center' }}>
          <Waves on size={130} color={c.link} ms={2800} />
          <Animated.View style={{ width: 108, height: 108, borderRadius: 54, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', transform: [{ scale: ring }] }}><Pop delay={300}><Icon name="check" size={58} color={c.onPrimary} /></Pop></Animated.View>
        </View>
        <Rise at={5}><Text accessibilityRole="header" style={{ color: c.text, fontSize: 30, fontWeight: '300', textAlign: 'center' }}>Viaje finalizado</Text></Rise>
        {trip ? <Rise at={6} style={{ width: '100%', maxWidth: 460 }}><Card>
          <View style={{ alignItems: 'center' }}><T soft>{name}</T><Text adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.text, fontSize: 46, fontWeight: '300', fontVariant: ['tabular-nums'] }}>{trip.last_seq ? fmtKm(km) : NO_DATA}</Text></View>
          <Row label="Tiempo" value={trip.finished_ms === null ? NO_DATA : fmtDuration(trip.finished_ms - trip.started_ms)} />
          <Row label="Envío" value={pending ? 'Guardado, se envía solo' : 'Enviado'} tone={pending ? 'warn' : 'ok'} />
        </Card></Rise> : null}
      </View>
      <Rise at={8} style={{ gap: 10 }}><Button label="Listo" onPress={home} /><Button kind="plain" icon="ruta" label="Ver recorrido" onPress={() => { home(); go({ name: 'recorrido', tripId }); }} /></Rise>
    </View>
  );
}
