import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard } from 'react-native';
import { checkStart, parseOdometer } from '../../domain/odometer.ts';
import { fmtOdo, NO_DATA } from '../../domain/format.ts';
import { goodFix, phoneGate } from '../../domain/start-gate.ts';
import type { Gate } from '../../domain/start-gate.ts';
import { plateText, truckNote, truckTitle } from '../../domain/truck.ts';
import { AppError } from '../../data/error.ts';
import type { Place, ServerTrip, Truck } from '../../platform/api.ts';
import { resolveNeed } from '../../platform/setup.ts';
import { currentFix, ensureTracking, lastKnownMs, requireCanTrack, SOURCE } from '../../platform/tracking.ts';
import { GpsGate } from '../gps-gate.tsx';
import { Button, Card, confirm, Field, Notice, Page, T, useAction, useApp } from '../kit.tsx';
import { GpsOn, Ready } from '../ready.tsx';
import { DestinationPicker, NOWHERE, PickOnMap } from '../destination.tsx';
import type { Destination } from '../destination.tsx';

export function NewTrip() {
  const { rt, go, home } = useApp();
  const boot = rt.bootstrap();
  const [planned, setPlanned] = useState<ServerTrip | null>(null);
  const [truckId, setTruckId] = useState<string | null>(boot?.trucks.length === 1 ? boot.trucks[0]!.id : null);
  const [from, setFrom] = useState<Place | null>(null), [to, setTo] = useState<Destination>(NOWHERE), [marking, setMarking] = useState(false);
  const [fromText, setFromText] = useState(''), [odo, setOdo] = useState('');
  const [busy, run] = useAction(), [gate, setGate] = useState<Gate | null>(null), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const truck: Truck | undefined = boot?.trucks.find((k) => k.id === truckId), asks = rt.usesOdometer(), km = asks ? parseOdometer(odo) : null;
  // El último odómetro conocido puede estar en este teléfono y todavía no en el servidor.
  const local = truck ? rt.store.trips(rt.session!.user.driverId!).find((t) => t.truck_id === truck.id && t.odometer_end_km !== null)?.odometer_end_km ?? null : null;
  const ref = truck ? Math.max(truck.odometerRefKm ?? -1, local ?? -1) : -1, refKm = ref < 0 ? null : ref;
  const used = rt.store.usedPlannedIds();
  const plannedHere = boot?.plannedTrips.filter((p) => boot.trucks.some((k) => k.id === p.truckId) && !used.has(p.id)) ?? [];

  /** Sin GPS no sale: muestra qué falta y, resuelto, sigue con lo que ya estaba elegido. `run` evita dos inicios a la vez. */
  const start = (o: { again?: boolean; anyway?: boolean; fixing?: Gate } = {}) => run(async () => {
    if (!truck || (asks && km === null)) return;
    const check = km === null || o.again ? null : checkStart(km, refKm);
    if (check && km !== null && !check.ok && !(await confirm('Revisá el odómetro', `${fmtOdo(km)}. ${check.warnings.join(' ')}`, 'Es correcto'))) return;
    if (o.fixing && o.fixing !== 'SENAL') await resolveNeed(o.fixing);
    await rt.refreshPhone(true);
    const missing = phoneGate(rt.recorder.phone);
    if (missing) { setGate(missing); return; }
    await requireCanTrack();
    const got = await currentFix(), fix = got && goodFix(got.accuracyM) ? got : null;
    if (!fix && !o.anyway) { setGate('SENAL'); return; }
    const known = fix ? null : got?.t ?? await lastKnownMs();
    if (!here.current) return; // volvió atrás mientras se buscaba el GPS
    if (AppState.currentState !== 'active') throw new AppError('APP_OCULTA', 'Dejá la app abierta hasta que empiece el viaje.');
    rt.store.startTrip({
      driverId: rt.session!.user.driverId!, truckId: truck.id, plate: truck.plate, plannedTripId: planned?.id ?? null, odometerStartKm: km,
      originPlaceId: from?.id ?? null, destinationPlaceId: to.place?.id ?? null, originText: from ? null : fromText, destinationText: to.place ? null : to.text, destinationSpot: to.spot,
      originLabel: planned?.originName ?? from?.name ?? (fromText.trim() || null), destinationLabel: planned?.destinationName ?? to.place?.name ?? (to.text.trim() || null), startFix: fix, afterMs: known === null ? null : known + 1,
    });
    if (fix) rt.recorder.record([fix], { source: SOURCE });
    home(); go({ name: 'viaje' });
    // Con posición se abre el mapa y se acerca al camión; "Volver" lleva al viaje.
    if (fix) go({ name: 'recorrido', tripId: rt.store.activeTrip()!.id });
    // El viaje ya está guardado. Si el sistema no deja encender el seguimiento, la pantalla del viaje lo muestra y se reintenta.
    await ensureTracking(rt);
    void rt.sync({ force: true });
  });

  if (!boot) return <Page title="Iniciar viaje"><Notice tone="warn">Conectate para ver tus camiones.</Notice></Page>;
  if (gate) return <GpsGate gate={gate} busy={busy} onFix={() => start({ again: true, fixing: gate })} onCheck={() => start({ again: true })} onAnyway={() => start({ again: true, anyway: true })} onCancel={() => setGate(null)} />;
  if (marking) return <PickOnMap onCancel={() => setMarking(false)} onPick={(d) => { setTo(d); setMarking(false); }} />;
  return (
    <Page title="Iniciar viaje" back={!busy} footer={<Button label="Iniciar viaje" busy={busy} disabled={!truck || (asks && km === null)} onPress={() => start()} />}>
      <GpsOn /><Ready quiet />
      {plannedHere.length ? <><T bold>Programados</T>{plannedHere.map((p) => (
        <Card key={p.id} selected={planned?.id === p.id} onPress={() => { const on = planned?.id !== p.id; setPlanned(on ? p : null); if (on) setTruckId(p.truckId); }}>
          <T bold>{truckTitle(p)}</T><T soft>{[p.truckName ? plateText(p.plate) : null, p.code].filter(Boolean).join(' · ')}</T><T>{p.originName ?? NO_DATA} → {p.destinationName ?? NO_DATA}</T>
        </Card>))}</> : null}
      <T bold>Camión</T>
      {boot.trucks.length ? boot.trucks.map((k) => (
        <Card key={k.id} selected={k.id === truckId} onPress={() => { setTruckId(k.id); if (planned && planned.truckId !== k.id) setPlanned(null); }}>
          <T big>{truckTitle(k)}</T>{truckNote(k) ? <T soft>{truckNote(k)}</T> : null}
        </Card>)) : <Notice tone="warn">Sin camión asignado. Avisá a la oficina.</Notice>}
      {planned ? null : <>
        <PlacePicker label="Origen" places={boot.places} value={from} onPick={setFrom} text={fromText} onText={setFromText} />
        <DestinationPicker value={to} onChange={setTo} onMap={() => { Keyboard.dismiss(); setMarking(true); }} />
      </>}
      {asks ? <Field label="Odómetro (km)" value={odo} onChangeText={setOdo} keyboardType="decimal-pad"
        hint={odo && km === null ? 'Número no válido. Ej.: 123456' : km !== null ? `= ${fmtOdo(km)}` : truck ? `Último: ${fmtOdo(refKm)}` : undefined} /> : null}
    </Page>
  );
}

function PlacePicker({ label, places, value, onPick, text, onText }: { label: string; places: Place[]; value: Place | null; onPick: (p: Place | null) => void; text: string; onText: (t: string) => void }) {
  const q = text.trim().toLowerCase();
  if (value) return <Card selected onPress={() => onPick(null)}><T soft>{label}</T><T bold>{value.name}</T><T soft>Cambiar</T></Card>;
  const found = q ? places.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 5) : [];
  return <><Field label={label} value={text} onChangeText={onText} maxLength={200} placeholder="Lugar" />{found.map((p) => <Card key={p.id} onPress={() => onPick(p)}><T>{p.name}</T></Card>)}</>;
}
