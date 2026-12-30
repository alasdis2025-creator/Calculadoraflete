import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Image, KeyboardAvoidingView, Linking, Pressable, ScrollView, Text, useColorScheme, useWindowDimensions, View } from 'react-native';
import type { MapRef } from '@maplibre/maplibre-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { googleMapsUrl, sameName, wazeUrl } from '@alas/core/links';
import { destinationOf } from '../../domain/destination.ts';
import { fmtAccuracy, fmtAgo, fmtDateTime, fmtDuration, fmtKm, fmtOdo, fmtSpeed, NO_DATA } from '../../domain/format.ts';
import { checkStart, parseOdometer } from '../../domain/odometer.ts';
import { placeAt } from '../../domain/place.ts';
import { nextNeed } from '../../domain/ready.ts';
import { goodFix, phoneGate } from '../../domain/start-gate.ts';
import type { Gate } from '../../domain/start-gate.ts';
import { grow } from '../../domain/track.ts';
import type { Drawn } from '../../domain/track.ts';
import { nameById, plateText, sizeOf, suggested, truckTitle } from '../../domain/truck.ts';
import { AppError } from '../../data/error.ts';
import type { PointRow, TripRow } from '../../data/store.ts';
import type { Truck } from '../../platform/api.ts';
import { useHere } from '../../platform/here.ts';
import { useJob } from '../../platform/prepare.ts';
import { resolveNeed } from '../../platform/setup.ts';
import { currentFix, ensureTracking, lastKnownMs, lastStorageError, requireCanTrack, SOURCE } from '../../platform/tracking.ts';
import { availableUpdate, openUpdate } from '../../platform/update.ts';
import { TRUCK_ART } from '../art.ts';
import type { IconName } from '../art.ts';
import { useCity } from '../city.ts';
import { DestinationPanel, MapPin, nameOf, NOWHERE, spotOf } from '../destination.tsx';
import type { Destination } from '../destination.tsx';
import { DriveMap } from '../drive-map.tsx';
import type { Spot } from '../drive-map.tsx';
import { GpsGate } from '../gps-gate.tsx';
import { GuidePill, keepGuide, PREVIEW, useGuide } from '../guide.tsx';
import { Badge, Button, confirm, Field, Icon, Notice, Round, Row, Stat, T, useAction, useApp, useNow, useTheme, fill } from '../kit.tsx';
import type { Tone } from '../kit.tsx';
import { Pop, Rise, Slide, Touch, Waves, useCount } from '../motion.tsx';
import { Ready } from '../ready.tsx';
import { Setup } from '../setup.tsx';
import { BAR } from '../tabs.tsx';
import { TrucksPanel, TruckScene, TruckStrip } from '../trucks.tsx';

/** Con lo necesario ya resuelto, volver a esta pantalla no repite la entrada. */
let opened = false;
const FRESH_MS = 10_000, SHARP_M = 40;

/** La pantalla del conductor: el mapa siempre debajo, y encima lo justo para salir o para manejar. */
export function Drive({ shown }: { /** Nada la tapa. */ shown: boolean }) {
  const { rt, draft, refresh, go, setBar, onBar } = useApp(), c = useTheme(), i = useSafeAreaInsets(), night = useColorScheme() === 'dark';
  const trip = rt.store.activeTrip(), now = useNow(trip ? 1000 : 4000);
  const phone = rt.recorder.phone, [read, setRead] = useState(phone.permission !== null), [isOpen, setOpen] = useState(opened || trip !== null);
  useEffect(() => { if (!read) rt.refreshPhone(true).catch(() => {}).finally(() => setRead(true)); }, [rt, read]);
  const allowed = phone.permission === 'SIEMPRE' || phone.permission === 'EN_USO';
  const here = useHere(!trip && shown && allowed && phone.servicesOn !== false);

  const last = trip ? rt.store.lastPoint(trip.id) : null, fix = rt.recorder.lastFix, moving = (last?.speed_mps ?? 0) > 2;
  const at = useMemo<Spot | null>(() => (trip ? last && { lat: last.lat, lon: last.lon, heading: moving ? fix?.headingDeg ?? null : null, key: last.seq } : here && { lat: here.lat, lon: here.lon, heading: null, key: here.t }), [trip?.id, last?.seq, here]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useRef<Drawn | null>(null), lines = useMemo(() => { if (!trip) return null; const cfg = rt.store.tracking(); drawn.current = grow(drawn.current, trip.id, last, () => rt.store.points(trip.id), cfg.gapS * 1000, cfg.maxAccuracyM); return drawn.current.lines; }, [rt, trip?.id, last?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  const [to, setToState] = useState<Destination>(draft.to ?? NOWHERE), setTo = (d: Destination) => { draft.to = d; setToState(d); };
  const [truckId, setTruckState] = useState<string | null>(draft.truckId), setTruck = (id: string | null) => { draft.truckId = id; setTruckState(id); };
  const boot = rt.bootstrap(), trucks = boot?.trucks ?? [], picked = trucks.find((k) => k.id === truckId), chosen = picked ?? trucks.find((k) => k.id === suggested(trucks));
  const size = sizeOf(trip ? trucks.find((k) => k.id === trip.truck_id) : chosen);
  const [planned, setPlannedState] = useState(draft.planned), setPlanned = (p: typeof planned) => { draft.planned = p; setPlannedState(p); };
  // Uno programado trae su destino, y también se lo puede corregir.
  const goal = planned && !nameOf(to) ? (planned.destinationLat != null && planned.destinationLon != null ? { lat: planned.destinationLat, lon: planned.destinationLon } : null) : spotOf(to);
  const target = trip ? destinationOf(trip, boot, rt.store.movedTo(trip.id)) : null, spot = target !== null && typeof target !== 'string' ? target : trip ? null : goal, seen = useMemo(() => spot && { lat: spot.lat, lon: spot.lon }, [spot?.lat, spot?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = trip ? last : here && { seq: Math.round(here.t / 1000), t_ms: here.t, lat: here.lat, lon: here.lon, speed_mps: null, accuracy_m: here.accuracyM };
  const guide = useGuide(trip?.id ?? PREVIEW, seen, from);

  // Plegada muestra más mapa. Sin camiones, o con el viaje en otro teléfono, no hay nada que plegar.
  const [wide, setWide] = useState(false), stuck = !trip && (!trucks.length || rt.foreignTrip() !== null), sheet = wide || stuck, base = BAR + i.bottom;
  const map = useRef<MapRef>(null), box = useRef({ w: 0, h: 0 }), [follow, setFollow] = useState(true), [overview, setOverview] = useState(0), [picking, setPicking] = useState<{ name: string; from: { lat: number; lon: number } | null } | null>(null), [panning, setPanning] = useState(false);
  const [bottom, setBottom] = useState(300), [top, setTop] = useState(120), [panel, setPanel] = useState<'camion' | 'destino' | null>(null), onFollow = useCallback((v: boolean) => setFollow(v), []);
  // Con destino elegido se muestra el camino entero antes de salir; al iniciar, vuelve al camión.
  const shownGuide = useRef<string | null>(null);
  useEffect(() => { if (!trip && guide && shownGuide.current !== guide.key) { shownGuide.current = guide.key; setFollow(false); setOverview((n) => n + 1); } }, [trip, guide]);
  useEffect(() => { if (!spot && !trip) { shownGuide.current = null; setFollow(true); } }, [spot === null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (trip) { setFollow(true); setPicking(null); setPanel(null); } }, [trip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [busy, run] = useAction(), [gate, setGate] = useState<Gate | null>(null), visible = useRef(true), hereNow = useRef(here); hereNow.current = here;
  useEffect(() => { visible.current = true; return () => { visible.current = false; }; }, []);
  const [odo, setOdoState] = useState(draft.odo), setOdo = (v: string) => { draft.odo = v; setOdoState(v); };
  const truck: Truck | undefined = chosen, asks = rt.usesOdometer(), km = asks ? parseOdometer(odo) : null;
  // El último odómetro conocido puede estar en este teléfono y todavía no en el servidor.
  const local = truck && asks ? rt.store.trips(rt.session!.user.driverId!).find((t) => t.truck_id === truck.id && t.odometer_end_km !== null)?.odometer_end_km ?? null : null;
  const ref = truck ? Math.max(truck.odometerRefKm ?? -1, local ?? -1) : -1, refKm = ref < 0 ? null : ref;

  /** Sin GPS no sale: muestra qué falta y, resuelto, sigue con lo que ya estaba elegido. `run` evita dos inicios a la vez. */
  const start = (o: { again?: boolean; anyway?: boolean; fixing?: Gate } = {}) => run(async () => {
    if (!truck || (asks && km === null)) return;
    if (truck.inUse && !o.again && !(await confirm('Figura en viaje', `${truckTitle(truck)} lo tiene otro conductor. Si lo tenés vos, seguí.`, 'Lo tengo yo'))) return;
    const check = km === null || o.again ? null : checkStart(km, refKm);
    if (check && km !== null && !check.ok && !(await confirm('Revisá el odómetro', `${fmtOdo(km)}. ${check.warnings.join(' ')}`, 'Es correcto'))) return;
    if (o.fixing && o.fixing !== 'SENAL') await resolveNeed(o.fixing);
    await rt.refreshPhone(true);
    const missing = phoneGate(rt.recorder.phone);
    if (missing) { setGate(missing); return; }
    await requireCanTrack();
    // La posición que ya está en el mapa, si es de recién y precisa, evita esperar otra.
    const live = hereNow.current, now = live && Date.now() - live.t < FRESH_MS && (live.accuracyM ?? 999) <= SHARP_M ? live : null;
    const got = now ?? await currentFix(), fix = got && goodFix(got.accuracyM) ? got : null;
    if (!fix && !o.anyway) { setGate('SENAL'); return; }
    const known = fix ? null : got?.t ?? await lastKnownMs();
    if (!visible.current) return; // se fue de la pantalla mientras se buscaba el GPS
    if (AppState.currentState !== 'active') throw new AppError('APP_OCULTA', 'Dejá la app abierta hasta que empiece el viaje.');
    const aim = to, place = placeAt(boot?.places ?? [], fix);
    const next = rt.store.startTrip({
      driverId: rt.session!.user.driverId!, truckId: truck.id, plate: truck.plate, plannedTripId: planned?.id ?? null, odometerStartKm: km,
      originPlaceId: null /* el servidor lo reconoce por la posición */, destinationPlaceId: aim.place?.id ?? null, originText: null, destinationText: aim.place ? null : aim.text, destinationSpot: aim.spot,
      originLabel: planned?.originName ?? place?.name ?? null, destinationLabel: nameOf(aim) || (planned?.destinationName ?? null), startFix: fix, afterMs: known === null ? null : known + 1,
    });
    if (goal) keepGuide(rt, next.id, goal);
    if (fix) rt.recorder.record([fix], { source: SOURCE });
    setGate(null); setWide(false); setTo(NOWHERE); setPlanned(null); setOdo(''); setFollow(true); refresh();
    // El viaje ya está guardado. Si el sistema no deja encender el seguimiento, la pantalla lo muestra y se reintenta.
    await ensureTracking(rt);
    void rt.sync({ force: true });
  });

  const pickPoint = () => run(async () => {
    if (!picking) return;
    const { w, h } = box.current, p = await map.current!.unproject([w / 2, h / 2]), at = { lat: p[1], lon: p[0] };
    // Con nombre se entiende en los reportes; sin respuesta queda como punto.
    const near = sameName(picking.name, picking.from, at) ? null : await Promise.race([rt.authed<{ item: { name: string } | null }>('GET', `/geo/near?lat=${at.lat.toFixed(6)}&lon=${at.lon.toFixed(6)}`).catch(() => null), new Promise<null>((r) => setTimeout(r, 3000, null))]);
    const text = sameName(picking.name, picking.from, at) ? picking.name : near?.item ? `Cerca de ${near.item.name}`.slice(0, 200) : 'Punto en el mapa';
    choose({ text, place: null, spot: at }); setPicking(null);
  });
  /** Ya en viaje se avisa a la oficina y el trayecto se pide de nuevo hasta el punto nuevo. */
  const choose = (d: Destination) => {
    setPanel(null);
    if (!trip) { setTo(d); setWide(true); return; }
    const s = spotOf(d); rt.store.changeDestination(trip.id, { placeId: d.place?.id ?? null, text: null, lat: s?.lat ?? null, lon: s?.lon ?? null }, nameOf(d));
    setFollow(true); refresh(); void rt.sync({ force: true });
  };
  const goalName = trip ? trip.destination : nameOf(to) || (planned?.destinationName ?? null);
  const mark = (name: string | null, from: { lat: number; lon: number } | null) => { setPanel(null); setFollow(false); setPicking({ name: name ?? '', from }); };
  const unmark = () => { setPicking(null); if (guide && !trip) setOverview((n) => n + 1); else setFollow(true); };

  // Solo lo que impide registrar vuelve a tapar el mapa. En viaje nunca: ahí se avisa encima.
  const stop = !trip && !gate && read && (isOpen ? phoneGate(phone) !== null : true);
  const hidden = !isOpen || stop || gate !== null || picking !== null || panel !== null, middle = trip ? 'finalizar' : sheet && !stuck ? 'cerrar' : 'iniciar';
  useEffect(() => { setBar({ middle, busy, hidden }); }, [setBar, middle, busy, hidden]);
  useEffect(() => { onBar.current = (what) => { if (what === 'camiones') setPanel('camion'); else if (trip) go({ name: 'finalizar' }); else if (shown) setWide(!wide); else setWide(true); }; return () => { onBar.current = null; }; });
  // Volver, con la hoja abierta, la pliega en vez de salir.
  const folds = shown && wide && !trip && !hidden;
  useEffect(() => { if (!folds) return; const b = BackHandler.addEventListener('hardwareBackPress', () => { setWide(false); return true; }); return () => b.remove(); }, [folds]);
  if (!read) return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  return (
    <View onLayout={(e) => { box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; }} style={{ flex: 1, backgroundColor: c.bg }} importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}>
      {isOpen ? <>
        <DriveMap mapRef={map} at={at} size={size} live={trip !== null} night={night} lines={lines} guide={guide} to={seen} top={top} bottom={bottom} follow={follow} onFollow={onFollow} picking={picking !== null} pickAt={picking?.from ?? null} onHold={(p) => { if (shown && !busy) mark(null, p); }} overview={overview} onMove={setPanning} />
        {picking ? <PickSheet name={picking.name} moving={panning} busy={busy} bottom={i.bottom} onPick={pickPoint} onCancel={unmark} /> : <>
          <View pointerEvents="box-none" onLayout={(e) => setTop(Math.round(e.nativeEvent.layout.height))} style={{ position: 'absolute', left: 0, right: 0, top: 0, paddingTop: i.top + 10, paddingHorizontal: 14, gap: 10 }}>
            {trip ? <TripTop trip={trip} now={now} /> : sheet ? <PhoneChips /> : <><Where goal={goalName} onPress={() => setPanel('destino')} onClear={planned ? null : () => setTo(NOWHERE)} /><Strip trucks={trucks.length} onTrucks={() => setPanel('camion')} /></>}
          </View>
          <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: base }}>
            <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: 14, paddingBottom: 12, gap: 10 }}>
              <View pointerEvents="none" style={{ backgroundColor: night ? 'rgba(20,38,63,.75)' : 'rgba(255,255,255,.75)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7, flexShrink: 1 }}><Text style={{ color: c.soft, fontSize: 10 }}>OpenFreeMap © OpenMapTiles · © OpenStreetMap</Text></View>
              {!follow && at ? <Pop><Round name="gps" label={trip ? 'Seguir el camión' : 'Volver a mi posición'} onPress={() => setFollow(true)} /></Pop> : null}
            </View>
            {guide ? <View style={{ paddingBottom: 12 }}><GuidePill guide={guide} onPress={() => { setFollow(false); setOverview((n) => n + 1); }} /></View> : null}
            <View onLayout={(e) => setBottom(Math.round(e.nativeEvent.layout.height) + base + (guide ? 72 : 0))}>
              <Rise key={trip ? 'viaje' : sheet ? 'salida' : 'asoma'} by={trip || sheet ? 60 : 24} style={{ backgroundColor: c.card, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 18, paddingTop: 16, paddingBottom: trip || sheet ? 36 : 28, gap: 14, boxShadow: c.shadow }}>
                {trip ? <TripSheet trip={trip} last={last} now={now} moving={moving} onTo={() => setPanel('destino')} />
                  : !sheet ? <Peek truck={truck} count={trucks.length} planned={rt.bootstrap()?.plannedTrips.length ?? 0} onPress={() => setWide(true)} />
                  : <StartSheet trucks={trucks} truck={truck} onTruck={(k) => { setTruck(k.id); if (planned && planned.truckId !== k.id) setPlanned(null); }} onAll={() => setPanel('camion')} to={to} onTo={() => setPanel('destino')} onClear={() => setTo(NOWHERE)} onMove={() => mark(goalName, seen)}
                    planned={planned} onPlanned={(p) => { setPlanned(p); if (p) { setTruck(p.truckId); setTo(NOWHERE); } }} odometer={asks ? <Field inset label="Odómetro (km)" value={odo} onChangeText={setOdo} keyboardType="decimal-pad" hint={odo && km === null ? 'Número no válido. Ej.: 123456' : km !== null ? `= ${fmtOdo(km)}` : truck ? `Último: ${fmtOdo(refKm)}` : undefined} /> : null}
                    ready={Boolean(truck) && !(asks && km === null)} busy={busy} onStart={() => start()} />}
              </Rise>
            </View>
          </KeyboardAvoidingView>
        </>}
        {panel === 'camion' ? <TrucksPanel trucks={trucks} value={truck?.id ?? null} onPick={(k) => { setTruck(k.id); if (planned && planned.truckId !== k.id) setPlanned(null); setPanel(null); setWide(true); }} onClose={() => setPanel(null)} /> : null}
        {panel === 'destino' ? <DestinationPanel near={trip ? last : here} now={trip && seen ? goalName : null} moving={trip !== null && moving} onPick={choose} onMap={(name) => mark(name, name !== null && name === goalName ? seen : null)} onClose={() => setPanel(null)} /> : null}
      </> : null}
      {stop ? <Setup key={isOpen ? 'otra-vez' : 'entrada'} at={here} onDone={() => { opened = true; setOpen(true); }} /> : null}
      {gate ? <GpsGate gate={gate} busy={busy} onFix={() => start({ again: true, fixing: gate })} onCheck={() => start({ again: true })} onAnyway={() => start({ again: true, anyway: true })} onCancel={() => setGate(null)} /> : null}
    </View>
  );
}

const Chip = ({ icon, label, tone, onPress }: { icon: IconName; label: string; tone: Tone; onPress?: () => void }) => {
  const c = useTheme(), ink = tone === 'none' ? c.link : c[tone];
  return <Pop><Touch onPress={onPress} disabled={!onPress} depth={onPress ? 0.95 : 1} accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 38, borderRadius: 19, paddingHorizontal: 13, backgroundColor: c.card, boxShadow: c.shadow }}><Icon name={icon} size={17} color={ink} /><Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ color: ink, fontSize: 14, fontWeight: '600' }}>{label}</Text></Touch></Pop>;
};
/** GPS listo para viajar: check azul. Lo que falta lleva a resolverlo. */
function PhoneChips() {
  const { rt, refresh, go } = useApp(), [, run] = useAction(), p = rt.recorder.phone, need = nextNeed(p), job = useJob(), mine = rt.session?.user.driverId ?? '', pending = rt.store.pendingCount(mine), rejected = rt.store.rejected(1).length > 0;
  return (
    <View pointerEvents="box-none" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {need ? <Chip icon="alerta" label={need.action} tone={need.tone} onPress={() => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); })} /> : p.servicesOn && p.permission ? <Chip icon="check" label="GPS activo" tone="ok" /> : null}
      {p.online === false ? <Chip icon="sinred" label="Sin internet" tone="warn" /> : null}
      {pending ? <Chip icon="enviar" label={`${pending} sin enviar`} tone="warn" onPress={() => run(async () => { await rt.sync({ force: true }); refresh(); })} /> : null}
      {rejected ? <Chip icon="alerta" label="Envíos rechazados" tone="bad" onPress={() => go({ name: 'problemas' })} /> : null}
      {job?.state === 'BAJANDO' ? <Chip icon="mapa" label={`Mapa ${Math.floor(job.pct)}%`} tone="ok" /> : null}
    </View>
  );
}

/** El buscador de arriba: adónde va. */
function Where({ goal, onPress, onClear }: { goal: string | null; onPress: () => void; onClear: (() => void) | null }) {
  const c = useTheme();
  return (
    <Rise by={-20} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 22, padding: 6, boxShadow: c.shadow }}>
      <Pressable onPress={onPress} accessibilityRole="search" accessibilityLabel={goal ? `Destino: ${goal}` : '¿A dónde vas?'} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 46 }}>
        <View style={{ width: 46, height: 46, borderRadius: 16, ...fill(c), alignItems: 'center', justifyContent: 'center' }}><Image source={require('../../../assets/marca.png')} style={{ width: 29, height: 23 }} tintColor="#FFFFFF" resizeMode="contain" fadeDuration={0} /></View>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ flex: 1, color: goal ? c.text : c.soft, fontSize: 17, fontWeight: goal ? '600' : '400' }}>{goal || '¿A dónde vas?'}</Text>
        {goal ? null : <View style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}><Icon name="buscar" size={21} color={c.link} /></View>}
      </Pressable>
      {goal && onClear ? <Pressable onPress={onClear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Quitar destino" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Icon name="cerrar" size={20} color={c.link} /></Pressable> : null}
    </Rise>
  );
}
const LIGHT = { ok: ['#1F9D55', 'rgba(31,157,85,.2)'], warn: ['#F59E0B', 'rgba(245,158,11,.24)'], bad: ['#D92D20', 'rgba(217,45,32,.2)'] } as const;
/** Debajo del buscador y del mismo ancho: sus camiones, el GPS y la conexión. Siempre una línea, nunca más de tres. Lo que falta se toca y se resuelve. */
function Strip({ trucks, onTrucks }: { trucks: number; onTrucks: () => void }) {
  const { rt, refresh, go } = useApp(), c = useTheme(), [, run] = useAction(), p = rt.recorder.phone, need = nextNeed(p), job = useJob(), pending = rt.store.pendingCount(rt.session?.user.driverId ?? ''), rejected = rt.store.rejected(1).length > 0, { width, fontScale } = useWindowDimensions();
  type Item = { key: string; label: string; tone: Exclude<Tone, 'none'>; onPress?: () => void };
  const gps: Item | null = need ? { key: 'falta', label: need.action, tone: need.tone, onPress: () => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); }) }
    : p.servicesOn && p.permission ? { key: 'gps', label: width < 390 || fontScale > 1.05 ? 'GPS' : 'GPS activo', tone: 'ok' } : null;
  const link: Item | null = rejected ? { key: 'rechazo', label: 'Rechazados', tone: 'bad', onPress: () => go({ name: 'problemas' }) }
    : p.online === false ? { key: 'red', label: 'Sin internet', tone: 'warn' }
    : pending ? { key: 'enviar', label: `${pending} sin enviar`, tone: 'warn', onPress: () => run(async () => { await rt.sync({ force: true }); refresh(); }) }
    : job?.state === 'BAJANDO' ? { key: 'mapa', label: `Mapa ${Math.floor(job.pct)}%`, tone: 'ok' }
    // Con algo por resolver, el lugar es para eso.
    : p.online && !need ? { key: 'red', label: 'En línea', tone: 'ok' } : null;
  return (
    <Rise at={1} by={-14} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, padding: 5, backgroundColor: c.card, borderRadius: 20, boxShadow: c.shadow }}>
      <Touch onPress={onTrucks} depth={0.94} accessibilityRole="button" accessibilityLabel={`${trucks} ${trucks === 1 ? 'camión' : 'camiones'}. Ver la lista`} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 42, borderRadius: 15, paddingHorizontal: 12, ...fill(c) }}>
        <Icon name="camion" size={19} color={c.onPrimary} /><Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ color: c.onPrimary, fontSize: 14, fontWeight: '600' }}>{trucks} {trucks === 1 ? 'camión' : 'camiones'}</Text>
      </Touch>
      {[gps, link].map((x) => x && <View key={x.key} style={{ flexGrow: 1, flexShrink: 1 }}><Touch onPress={x.onPress} disabled={!x.onPress} depth={0.94} accessibilityRole={x.onPress ? 'button' : 'text'} accessibilityLabel={x.label} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, borderRadius: 15, paddingHorizontal: 7, backgroundColor: x.onPress ? c[`${x.tone}Bg`] : 'transparent' }}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: LIGHT[x.tone][1], alignItems: 'center', justifyContent: 'center' }}><Pop key={x.tone}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: LIGHT[x.tone][0] }} /></Pop></View>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ flexShrink: 1, color: x.onPress ? c[x.tone] : c.text, fontSize: 14, fontWeight: '600' }}>{x.label}</Text></Touch></View>)}
    </Rise>
  );
}
/** Lo que asoma abajo: el camión con el que sale. Al tocarlo se abre para iniciar. */
function Peek({ truck, count, planned, onPress }: { truck: Truck | undefined; count: number; planned: number; onPress: () => void }) {
  const c = useTheme();
  return <>
    <View pointerEvents="none" style={{ alignSelf: 'center', marginTop: -6, marginBottom: -4, width: 44, height: 5, borderRadius: 3, backgroundColor: c.line }} />
    <Touch onPress={onPress} depth={0.98} accessibilityRole="button" accessibilityLabel={truck ? `Tu camión: ${truckTitle(truck)}. Preparar la salida` : 'Elegí tu camión'} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 }}>
      {truck ? <View style={{ width: 88, height: 54, borderRadius: 18, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}><Slide key={truck.id}><Image source={TRUCK_ART[sizeOf(truck)]} style={{ width: 78, height: 39 }} resizeMode="contain" fadeDuration={0} /></Slide></View> : <Badge name="camion" size={50} />}
      <View style={{ flex: 1 }}><T bold>{truck ? truckTitle(truck) : 'Elegí tu camión'}</T><T soft>{planned ? `${planned} ${planned === 1 ? 'viaje programado' : 'viajes programados'}` : truck ? (truckTitle(truck) === truck.plate ? 'Tu camión' : plateText(truck.plate)) : `${count} ${count === 1 ? 'camión' : 'camiones'}`}</T></View>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-90deg' }] }}><Icon name="derecha" size={20} color={c.link} /></View>
    </Touch>
  </>;
}

type Planned = NonNullable<ReturnType<typeof useApp>['draft']['planned']>;
function StartSheet({ trucks, truck, onTruck, onAll, to, onTo, onClear, onMove, planned, onPlanned, odometer, ready, busy, onStart }: {
  trucks: Truck[]; truck: Truck | undefined; onTruck: (k: Truck) => void; onAll: () => void; to: Destination; onTo: () => void; onClear: () => void; /** Correr el punto en el mapa. */ onMove: () => void; planned: Planned | null; onPlanned: (p: Planned | null) => void; odometer: React.ReactNode; ready: boolean; busy: boolean; onStart: () => void;
}) {
  const { rt, refresh } = useApp(), c = useTheme(), { width } = useWindowDimensions(), [working, run] = useAction(), foreign = rt.foreignTrip(), update = availableUpdate(), boot = rt.bootstrap();
  const used = rt.store.usedPlannedIds(), planes = boot?.plannedTrips.filter((p) => trucks.some((k) => k.id === p.truckId) && !used.has(p.id)) ?? [], goal = nameOf(to) || (planned?.destinationName ?? '');
  if (foreign) return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}><Badge name="ruta" tone="warn" /><View style={{ flex: 1 }}><T bold>Viaje abierto en otro teléfono</T><T soft>{truckTitle(foreign)} · {fmtDateTime(foreign.startedAt ? Date.parse(foreign.startedAt) : null)}</T></View></View>
    <Button label="Continuar acá" busy={working} onPress={() => run(async () => { if (await confirm('¿Continuar acá?', 'Solo si el otro teléfono ya no registra.', 'Continuar')) { rt.adopt(foreign); refresh(); } })} />
  </>;
  if (!trucks.length) return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}><Badge name="camion" tone="warn" /><View style={{ flex: 1 }}><T bold>{boot ? 'Tu proveedor no tiene camiones activos' : 'Conectate para ver tus camiones'}</T>{boot ? <T soft>Avisá a la oficina.</T> : null}</View></View>
    <Button kind="plain" label="Actualizar" busy={working} onPress={() => run(async () => { await rt.refreshBootstrap(); refresh(); })} />
  </>;
  return <>
    {/* Instalar cierra la app: en viaje no se ofrece. */}
    {update ? <Touch onPress={() => run(async () => { await openUpdate(); })} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.okBg, borderRadius: 18, padding: 12 }}><Icon name="actualizar" size={22} color={c.link} /><View style={{ flex: 1 }}><T bold tone="ok">Versión nueva {update.versionName}</T></View><Icon name="derecha" size={20} color={c.link} /></Touch> : null}
    {planes.length ? <ScrollView style={{ flexGrow: 0, maxHeight: 156 }} contentContainerStyle={{ gap: 8 }} nestedScrollEnabled>{planes.map((p) => { const on = planned?.id === p.id; return (
      <Touch key={p.id} onPress={() => onPlanned(on ? null : p)} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 12, borderWidth: 2, borderColor: on ? c.link : c.tint, backgroundColor: on ? c.okBg : c.tint }}>
        <Icon name="ruta" size={22} color={c.link} /><View style={{ flex: 1 }}><T bold>{p.originName ?? NO_DATA} → {p.destinationName ?? NO_DATA}</T><T soft>Programado · {truckTitle(p)}</T></View><Pop on={on}><Icon name="check" size={22} color={c.link} /></Pop>
      </Touch>); })}</ScrollView> : null}
    <Text accessibilityRole="header" maxFontSizeMultiplier={1.3} style={{ color: c.text, fontSize: 21, fontWeight: '300' }}>{truck ? 'Tu camión' : 'Elegí tu camión'}</Text>
    <TruckStrip trucks={trucks} value={truck?.id ?? null} onPick={onTruck} onAll={onAll} wide={width - 36} />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderRadius: 20, backgroundColor: c.tint, paddingLeft: 16, paddingRight: 6 }}>
      <Pressable onPress={planned ? undefined : onTo} disabled={Boolean(planned)} accessibilityRole="button" accessibilityLabel={goal ? `Destino: ${goal}` : 'Elegir destino, opcional'} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
        <Icon name="pin" size={22} color={c.link} /><Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ flex: 1, color: goal ? c.text : c.soft, fontSize: 17, fontWeight: goal ? '600' : '400' }}>{goal || '¿A dónde vas? (opcional)'}</Text>
      </Pressable>
      {goal ? <Touch onPress={onMove} depth={0.93} accessibilityRole="button" accessibilityLabel="Mover el destino en el mapa" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, borderRadius: 20, paddingHorizontal: 13, backgroundColor: c.card }}><Icon name="precisa" size={18} color={c.link} /><Text maxFontSizeMultiplier={1.2} style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>Mover</Text></Touch> : null}
      {nameOf(to) ? <Round name="cerrar" label="Quitar destino" size={40} onPress={onClear} /> : null}
    </View>
    {odometer}
    <View style={{ alignItems: 'center', justifyContent: 'center' }}><Button style={{ width: width - 36, minHeight: 64, borderRadius: 24 }} icon={busy || !truck ? undefined : 'ubicacion'} label={busy ? 'Buscando tu GPS…' : truck ? 'Iniciar viaje' : 'Elegí tu camión para salir'} busy={busy} disabled={!ready} onPress={onStart} /></View>
  </>;
}

const GPS: Record<string, [string, Tone]> = { OK: ['Con señal', 'ok'], IMPRECISO: ['Señal débil', 'warn'], SIN_SENAL: ['Sin señal', 'bad'], DESCONOCIDO: ['Buscando', 'warn'] };
function TripTop({ trip, now }: { trip: TripRow; now: number }) {
  const { rt, go } = useApp(), c = useTheme(), name = nameById(rt.bootstrap()?.trucks, trip.truck_id, trip.plate), phone = rt.recorder.phone, state = rt.recorder.gpsState(), gps = GPS[state]!, pending = rt.store.pendingCount(trip.driver_id), at = rt.recorder.lastFixAt;
  return <>
    <Rise by={-20} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.card, borderRadius: 26, paddingVertical: 10, paddingLeft: 18, paddingRight: 18, boxShadow: c.shadow }}>
      <View style={{ width: 14, height: 14, alignItems: 'center', justifyContent: 'center' }}><Waves on={state === 'OK'} size={26} color={c.link} /><View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: gps[1] === 'ok' ? c.link : c[gps[1] as 'warn'] }} /></View>
      <View style={{ flex: 1 }}><Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.text, fontSize: 18, fontWeight: '600' }}>{name}</Text><Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.soft, fontSize: 14 }}>{[name === trip.plate ? null : plateText(trip.plate), 'En viaje'].filter(Boolean).join(' · ')}</Text></View>
    </Rise>
    {/* Lo que impide registrar no puede quedar tapado por el mapa. */}
    {lastStorageError ? <Notice tone="bad">{/full/i.test(lastStorageError) ? 'Viaje sin guardar. Liberá espacio.' : 'Viaje sin guardar. Avisá a la oficina.'}</Notice> : null}
    {phoneGate(phone) ? <Ready /> : <View pointerEvents="box-none" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Chip key={state} icon={gps[1] === 'ok' ? 'check' : 'gps'} label={state === 'SIN_SENAL' ? `Sin señal GPS${at === null ? '' : `, ${fmtAgo(at, now)}`}` : `GPS ${gps[0].toLowerCase()}`} tone={gps[1]} />
      {phone.online === false ? <Chip icon="sinred" label="Sin internet, se guarda igual" tone="warn" /> : null}
      {pending && phone.online !== false ? <Chip icon="enviar" label={`${pending} sin enviar`} tone="warn" /> : null}
      {!rt.session?.token ? <Chip icon="alerta" label="Sesión vencida. Entrar" tone="bad" onPress={() => go({ name: 'sesion' })} /> : null}
    </View>}
  </>;
}

const Act = ({ icon, label, onPress, tone = 'none' }: { icon: IconName; label: string; onPress: () => void; tone?: Tone }) => {
  const c = useTheme();
  return <Touch onPress={onPress} depth={0.92} accessibilityRole="button" style={{ minWidth: 82, alignItems: 'center', gap: 6 }}><Badge name={icon} tone={tone} size={52} /><Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.soft, fontSize: 13, fontWeight: '500' }}>{label}</Text></Touch>;
};
function TripSheet({ trip, last, now, moving, onTo }: { trip: TripRow; last: PointRow | null; now: number; moving: boolean; onTo: () => void }) {
  const { rt, refresh } = useApp(), c = useTheme(), [busy, run] = useAction(), [more, setMore] = useState(false), city = useCity(last), boot = rt.bootstrap(), to = destinationOf(trip, boot, rt.store.movedTo(trip.id));
  const { phone, lastFix, lastFixAt } = rt.recorder, sync = rt.engine.state(), fresh = lastFixAt !== null && now - lastFixAt < 30_000, m = useCount(trip.distance_m, 0);
  // En un teléfono bajo manda el mapa: el dibujo del camión deja su lugar a los datos.
  const low = useWindowDimensions().height < 720, speed = fresh ? fmtSpeed(lastFix?.speedMps ?? null) : NO_DATA, time = fmtDuration(now - trip.started_ms);
  return <>
    <Pressable onPress={() => setMore(!more)} hitSlop={10} accessibilityRole="button" accessibilityLabel={more ? 'Menos datos' : 'Más datos'} accessibilityState={{ expanded: more }} style={{ alignItems: 'center', marginTop: -8, paddingVertical: 4 }}><View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: c.line }} /></Pressable>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: low ? 1.35 : 1 }} accessible accessibilityLabel={`Recorrido: ${last ? fmtKm(trip.distance_m) : 'sin puntos todavía'}`}>
        <Text style={{ color: c.soft, fontSize: 14 }} maxFontSizeMultiplier={1.2}>{trip.adopted ? 'Recorrido, este teléfono' : 'Recorrido'}</Text>
        <Text adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: c.text, fontSize: low ? 31 : 44, fontWeight: '300', fontVariant: ['tabular-nums'] }}>{last ? fmtKm(m) : NO_DATA}</Text>
      </View>
      {low ? <><Stat icon="reloj" label="En viaje" value={time} /><Stat icon="velocidad" label="Velocidad" value={speed} /></> : <TruckScene size={sizeOf(boot?.trucks.find((k) => k.id === trip.truck_id))} width={128} moving={moving && fresh} />}
    </View>
    {low ? null : <View style={{ flexDirection: 'row', gap: 12 }}><Stat icon="reloj" label="En viaje" value={time} /><Stat icon="velocidad" label="Velocidad" value={speed} /><Stat icon="pin" label="Ciudad" value={city ?? NO_DATA} /></View>}
    {more ? <Rise by={14} style={{ backgroundColor: c.tint, borderRadius: 20 }}><ScrollView style={{ flexGrow: 0, maxHeight: low ? 130 : 230 }} contentContainerStyle={{ padding: 14, gap: 4 }} nestedScrollEnabled>
      {low ? <Row label="Ciudad" value={city ?? NO_DATA} /> : null}
      <Row label="Destino" value={trip.destination ?? NO_DATA} />
      <Row label="Salida" value={fmtDateTime(trip.started_ms)} />
      {trip.odometer_start_km ? <Row label="Odómetro" value={fmtOdo(trip.odometer_start_km)} /> : null}
      <Row label="Precisión GPS" value={fresh ? fmtAccuracy(lastFix?.accuracyM ?? null) : NO_DATA} />
      <Row label="Último punto" value={last ? fmtAgo(last.t_ms, now) : NO_DATA} />
      <Row label="Último envío" value={fmtAgo(sync.lastContactMs, now)} />
      {sync.lastError && phone.online !== false ? <T tone="warn">{sync.lastError}</T> : null}
      {Math.abs(sync.clockSkewS ?? 0) > 120 ? <T tone="warn">Hora incorrecta. Activá la automática.</T> : null}
      <Button kind="plain" icon="enviar" label="Enviar ahora" busy={busy} style={{ minHeight: 48, marginTop: 6 }} onPress={() => run(async () => { await ensureTracking(rt); await rt.sync({ force: true }); refresh(); })} />
    </ScrollView></Rise> : null}
    {/* Finalizar e Incidencia están en el menú de abajo. */}
    {low && more ? null : !to ? <Button kind="plain" icon="pin" label={trip.destination ? 'Cambiar destino' : 'Agregar destino'} style={{ minHeight: 50 }} onPress={onTo} /> : <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
      <Act icon="pin" label="Destino" onPress={onTo} />
      <Act icon="mapa" label="Maps" onPress={() => run(async () => { await Linking.openURL(googleMapsUrl(to)); })} /><Act icon="ubicacion" label="Waze" onPress={() => run(async () => { await Linking.openURL(wazeUrl(to)); })} />
    </View>}
  </>;
}

function PickSheet({ name, moving, busy, bottom, onPick, onCancel }: { name: string; moving: boolean; busy: boolean; bottom: number; onPick: () => void; onCancel: () => void }) {
  const c = useTheme();
  return <>
    <MapPin moving={moving} onCancel={onCancel} />
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
      <Rise by={50} style={{ backgroundColor: c.card, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 18, paddingBottom: bottom + 16, gap: 10, boxShadow: c.shadow }}>
        <View style={{ alignItems: 'center' }}>{name ? <T bold>{name}</T> : null}<T soft>Mové el mapa hasta el lugar exacto</T></View>
        <Button icon="check" label="Es acá" busy={busy} disabled={moving} onPress={onPick} /><Button kind="plain" label="Volver" disabled={busy} onPress={onCancel} />
      </Rise>
    </View>
  </>;
}
