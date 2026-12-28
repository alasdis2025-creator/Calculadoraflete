import { useState } from 'react';
import { checkStart, parseOdometer } from '../../domain/odometer.ts';
import { fmtOdo, NO_DATA } from '../../domain/format.ts';
import type { Place, ServerTrip, Truck } from '../../platform/api.ts';
import { currentFix, ensureTracking, requireCanTrack, SOURCE } from '../../platform/tracking.ts';
import { Button, Card, confirm, Field, Notice, Page, T, useAction, useApp } from '../kit.tsx';

export function NewTrip() {
  const { rt, go, home } = useApp();
  const boot = rt.bootstrap();
  const [planned, setPlanned] = useState<ServerTrip | null>(null);
  const [truckId, setTruckId] = useState<string | null>(boot?.trucks.length === 1 ? boot.trucks[0]!.id : null);
  const [from, setFrom] = useState<Place | null>(null), [to, setTo] = useState<Place | null>(null);
  const [fromText, setFromText] = useState(''), [toText, setToText] = useState(''), [odo, setOdo] = useState('');
  const [busy, run] = useAction();
  const truck: Truck | undefined = boot?.trucks.find((k) => k.id === truckId), km = parseOdometer(odo);
  // El último odómetro conocido puede estar en este teléfono y todavía no en el servidor.
  const local = truck ? rt.store.trips(rt.session!.user.driverId!).find((t) => t.truck_id === truck.id && t.odometer_end_km !== null)?.odometer_end_km ?? null : null;
  const ref = truck ? Math.max(truck.odometerRefKm ?? -1, local ?? -1) : -1, refKm = ref < 0 ? null : ref;
  const used = rt.store.usedPlannedIds();
  const plannedHere = boot?.plannedTrips.filter((p) => boot.trucks.some((k) => k.id === p.truckId) && !used.has(p.id)) ?? [];

  const start = () => run(async () => {
    if (!truck || km === null) return;
    await requireCanTrack();
    const check = checkStart(km, refKm);
    if (!check.ok && !(await confirm('Revisá el odómetro', `${fmtOdo(km)}. ${check.warnings.join(' ')}`, 'Es correcto'))) return;
    const fix = await currentFix();
    rt.store.startTrip({
      driverId: rt.session!.user.driverId!, truckId: truck.id, plate: truck.plate, plannedTripId: planned?.id ?? null, odometerStartKm: km,
      originPlaceId: from?.id ?? null, destinationPlaceId: to?.id ?? null, originText: from ? null : fromText, destinationText: to ? null : toText,
      originLabel: planned?.originName ?? from?.name ?? (fromText.trim() || null), destinationLabel: planned?.destinationName ?? to?.name ?? (toText.trim() || null), startFix: fix,
    });
    if (fix) rt.recorder.record([fix], { source: SOURCE });
    home(); go({ name: 'viaje' });
    // El viaje ya está guardado. Si el sistema no deja encender el seguimiento, la pantalla del viaje lo muestra y se reintenta.
    await ensureTracking(rt);
    void rt.sync({ force: true });
  });

  if (!boot) return <Page title="Iniciar viaje"><Notice tone="warn">Conectate para ver tus camiones.</Notice></Page>;
  return (
    <Page title="Iniciar viaje" footer={<Button label="Iniciar viaje" busy={busy} disabled={!truck || km === null || (!planned && !to && !toText.trim())} onPress={start} />}>
      {plannedHere.length ? <><T bold>Programados</T>{plannedHere.map((p) => (
        <Card key={p.id} selected={planned?.id === p.id} onPress={() => { const on = planned?.id !== p.id; setPlanned(on ? p : null); if (on) setTruckId(p.truckId); }}>
          <T bold>{p.code} · {p.plate}</T><T>{p.originName ?? NO_DATA} → {p.destinationName ?? NO_DATA}</T>
        </Card>))}</> : null}
      <T bold>Camión</T>
      {boot.trucks.length ? boot.trucks.map((k) => (
        <Card key={k.id} selected={k.id === truckId} onPress={() => { setTruckId(k.id); if (planned && planned.truckId !== k.id) setPlanned(null); }}>
          <T big>{k.plate}</T><T soft>{[k.brand, k.model].filter(Boolean).join(' ') || NO_DATA}</T>
        </Card>)) : <Notice tone="warn">Sin camión asignado. Avisá a la oficina.</Notice>}
      {planned ? null : <>
        <PlacePicker label="Origen" places={boot.places} value={from} onPick={setFrom} text={fromText} onText={setFromText} />
        <PlacePicker label="Destino" places={boot.places} value={to} onPick={setTo} text={toText} onText={setToText} />
      </>}
      <Field label="Odómetro (km)" value={odo} onChangeText={setOdo} keyboardType="decimal-pad"
        hint={odo && km === null ? 'Número no válido. Ej.: 123456' : km !== null ? `= ${fmtOdo(km)}` : truck ? `Último: ${fmtOdo(refKm)}` : undefined} />
    </Page>
  );
}

function PlacePicker({ label, places, value, onPick, text, onText }: { label: string; places: Place[]; value: Place | null; onPick: (p: Place | null) => void; text: string; onText: (t: string) => void }) {
  const q = text.trim().toLowerCase();
  if (value) return <Card selected onPress={() => onPick(null)}><T soft>{label}</T><T bold>{value.name}</T><T soft>Cambiar</T></Card>;
  const found = q ? places.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 5) : [];
  return <><Field label={label} value={text} onChangeText={onText} maxLength={200} placeholder="Lugar" />{found.map((p) => <Card key={p.id} onPress={() => onPick(p)}><T>{p.name}</T></Card>)}</>;
}
