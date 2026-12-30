import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, Text, useWindowDimensions, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nextNeed } from '../domain/ready.ts';
import type { NeedId } from '../domain/ready.ts';
import { zoneAt } from '../domain/zones.ts';
import { downloadedZones } from '../platform/offlineMap.ts';
import { prepareZone, useJob } from '../platform/prepare.ts';
import { resolveNeed } from '../platform/setup.ts';
import { ensureTracking } from '../platform/tracking.ts';
import type { IconName } from './art.ts';
import { Badge, Button, Icon, T, useAction, useApp, useTheme } from './kit.tsx';
import { Bar, Pop, Rise, useStill, Waves } from './motion.tsx';

const LATER = 'permisos_despues', LATER_MS = 24 * 3600_000, MAP_LATER = 'mapa_despues', MAP_LATER_MS = 7 * 24 * 3600_000;
type Later = Partial<Record<NeedId, number>>;
/** Lo que dejó para después: se le vuelve a pedir al día siguiente. */
export function useLater(): [later: NeedId[], put: (id: NeedId) => void] {
  const { rt } = useApp(), [, bump] = useState(0), all = rt.store.get<Later>(LATER) ?? {};
  return [(Object.keys(all) as NeedId[]).filter((id) => Math.abs(Date.now() - all[id]!) < LATER_MS), (id) => { rt.store.set(LATER, { ...all, [id]: Date.now() }); bump((n) => n + 1); }];
}

const STEPS: { icon: IconName; label: string; note?: string; ids: NeedId[] }[] = [
  { icon: 'gps', label: 'GPS encendido', ids: ['GPS'] }, { icon: 'ubicacion', label: 'Ubicación precisa', ids: ['PERMISO', 'PRECISION'] }, { icon: 'siempre', label: 'En segundo plano', note: 'Elegí «Permitir todo el tiempo»', ids: ['SIEMPRE'] },
  { icon: 'avisos', label: 'Notificación del viaje', note: 'También con la pantalla bloqueada', ids: ['AVISOS'] }, { icon: 'bateria', label: 'Batería sin límite', note: 'Para que el teléfono no corte el viaje', ids: ['BATERIA'] },
  { icon: 'actualizar', label: 'Inicio automático', note: 'Buscá ALAS FLEET y activala', ids: ['INICIO'] },
];
/** Cómo se va a ver el viaje en la pantalla bloqueada. Es un ejemplo: no muestra ningún viaje real. */
function NoticePreview() {
  return (
    <View accessible accessibilityLabel="Ejemplo de la notificación del viaje" style={{ borderRadius: 24, backgroundColor: '#0D5B83', padding: 16, gap: 10, boxShadow: '0 10px 28px rgba(13,40,70,.28)' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text maxFontSizeMultiplier={1.1} style={{ color: '#CFE4F2', fontSize: 13 }}>ALAS FLEET · Ejemplo</Text>
          <Text maxFontSizeMultiplier={1.1} style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '600' }}>En viaje a tu destino</Text>
          <Text maxFontSizeMultiplier={1.1} style={{ color: '#E6F1F8', fontSize: 14 }}>Tu camión · km recorridos</Text>
        </View>
        <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: '#EAF0FB', alignItems: 'center', justifyContent: 'center' }}><Icon name="camion" size={28} color="#0D5B83" /></View>
      </View>
      <Bar value={0.6} color="#FFFFFF" track="rgba(255,255,255,.26)" />
    </View>
  );
}
type State = 'listo' | 'ahora' | 'falta' | 'despues' | 'cargando';

/**
 * La entrada del conductor: los permisos de a uno, sus camiones y el mapa de su zona. Con todo listo sigue solo al mapa.
 * El mapa se baja con el mismo toque que entra: el servicio de mapas exige que cada descarga la empiece una persona.
 */
export function Setup({ at, onDone }: { at: { lat: number; lon: number } | null; onDone: () => void }) {
  const { rt, refresh } = useApp(), c = useTheme(), i = useSafeAreaInsets(), { height, fontScale } = useWindowDimensions(), [later, putLater] = useLater(), [busy, run] = useAction(), job = useJob(), quiet = useStill();
  const phone = rt.recorder.phone, need = nextNeed(phone, later), boot = rt.bootstrap(), online = phone.online !== false, zone = zoneAt(at);
  const [has, setHas] = useState<boolean | null>(null), [asked, setAsked] = useState(false), out = useRef(new Animated.Value(1)).current, left = useRef(false);
  useEffect(() => { let on = true; downloadedZones(rt.store).then((z) => { if (on) setHas(Boolean(z[zone.id]?.complete && !z[zone.id]!.stale)); }, () => { if (on) setHas(true); }); return () => { on = false; }; }, [rt, zone.id]);
  useEffect(() => { if (!boot && online) rt.refreshBootstrap().then(refresh, () => {}); }, [boot === null, online]); // eslint-disable-line react-hooks/exhaustive-deps
  const skipped = Math.abs(Date.now() - (rt.store.get<number>(MAP_LATER) ?? 0)) < MAP_LATER_MS;
  const loading = job?.state === 'BAJANDO', mapOk = has === true || job?.state === 'LISTA', wantsMap = !need && boot !== null && online && !mapOk && !skipped && !asked;
  const done = !need && (boot !== null || !online) && (mapOk || skipped || !online || (asked && !loading));

  const alarm = need?.tone === 'bad' ? need.id : null, first = useRef(true);
  useEffect(() => { if (alarm && !first.current) Vibration.vibrate(120); first.current = false; }, [alarm]);
  const go = () => { if (left.current) return; left.current = true; if (quiet) onDone(); else Animated.timing(out, { toValue: 0, duration: 420, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => onDone()); };
  // El último tilde se llega a ver antes de pasar.
  useEffect(() => { if (!done) return; const t = setTimeout(go, 650); return () => clearTimeout(t); }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const ids = need ? [need.id] : [], missing = (x: NeedId[]) => x.some((id) => later.includes(id)) && !done && need === null;
  const bad: Record<NeedId, boolean> = { GPS: phone.servicesOn === false, PERMISO: phone.permission === 'NEGADO', PRECISION: phone.precise === false, SIEMPRE: phone.permission === 'EN_USO' || phone.permission === 'NEGADO', AVISOS: phone.notif === false, BATERIA: phone.saver === true, INICIO: phone.autostart === false };
  const rows: { icon: IconName; label: string; note?: string; state: State }[] = STEPS.filter((s) => (s.ids[0] !== 'BATERIA' || phone.saver !== null) && (s.ids[0] !== 'INICIO' || phone.autostart != null)).map((s) => ({
    icon: s.icon, label: s.label, ...(s.note ? { note: s.note } : {}), state: s.ids.some((id) => ids.includes(id)) ? 'ahora' : s.ids.some((id) => bad[id]) ? (missing(s.ids) || s.ids.some((id) => later.includes(id)) ? 'despues' : 'falta') : 'listo',
  }));
  rows.push({ icon: 'camion', label: 'Tus camiones', state: boot ? 'listo' : need ? 'falta' : online ? 'cargando' : 'despues' });
  rows.push({ icon: 'mapa', label: 'Mapa de tu zona', note: zone.name, state: mapOk ? 'listo' : loading ? 'cargando' : wantsMap ? 'ahora' : skipped || asked || !online ? 'despues' : 'falta' });
  // El ejemplo va solo si entra entero sin tocar los botones.
  const sample = need?.id === 'AVISOS' && fontScale <= 1.15 && height - i.top - i.bottom >= 420 + rows.length * 50, tight = rows.length > 7 || height < 700 || sample, ready = rows.filter((r) => r.state === 'listo').length;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, paddingTop: i.top + 20, paddingBottom: i.bottom + 16, paddingHorizontal: 20, opacity: out, transform: [{ scale: out.interpolate({ inputRange: [0, 1], outputRange: [1.12, 1] }) }] }]}>
      <View style={{ flex: 1, justifyContent: 'center', width: '100%', maxWidth: 460, alignSelf: 'center' }}>
        <Rise><Text accessibilityRole="header" maxFontSizeMultiplier={1.2} style={{ color: c.text, fontSize: 30, fontWeight: '300' }}>{done ? 'Todo listo' : 'Preparemos tu viaje'}</Text></Rise>
        <Rise at={1} style={{ marginTop: 16, marginBottom: 20 }}><Bar value={ready / rows.length} color={c.link} track={c.card} /></Rise>
        <Rise at={2} style={{ borderRadius: 26, backgroundColor: c.card, paddingHorizontal: 16, paddingVertical: 6, boxShadow: c.shadow }}>
          {rows.map((r, n) => (
            <View key={r.label} accessible accessibilityLabel={`${r.label}: ${r.state === 'listo' ? 'listo' : r.state === 'despues' ? 'para después' : r.state === 'cargando' ? 'cargando' : 'falta'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: tight ? 50 : 58, borderBottomWidth: n === rows.length - 1 ? 0 : 1, borderColor: c.tint, opacity: r.state === 'falta' ? 0.55 : 1 }}>
              <Badge name={r.icon} size={38} tone={r.state === 'ahora' ? (need?.tone === 'bad' ? 'bad' : need ? 'warn' : 'ok') : 'none'} />
              <View style={{ flex: 1 }}><T bold={r.state === 'ahora'}>{r.label}</T>{r.note && (r.state === 'ahora' || r.state === 'cargando') ? <T soft>{r.note}</T> : null}</View>
              <View style={{ width: 34, alignItems: 'center' }}>
                {r.state === 'listo' ? <Pop delay={n * 45}><View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#1D8FD1', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={17} color="#FFFFFF" /></View></Pop>
                  : r.state === 'cargando' ? (r.icon === 'mapa' && loading ? <Text style={{ color: c.link, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{Math.floor(job!.pct)}%</Text> : <ActivityIndicator color={c.link} />)
                  : r.state === 'despues' ? <Icon name="reloj" size={20} color={c.soft} />
                  : r.state === 'ahora' ? <View style={{ alignItems: 'center', justifyContent: 'center' }}><Waves on size={26} color={need ? c[need.tone] : c.link} /><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: need ? c[need.tone] : c.link }} /></View> : null}
              </View>
            </View>))}
        </Rise>
        {sample ? <Rise style={{ marginTop: 16 }}><NoticePreview /></Rise> : null}
        {loading ? <Rise style={{ marginTop: 16 }}><Bar value={job!.pct / 100} color={c.link} track={c.card} /></Rise> : null}
      </View>
      <View style={{ gap: 10, minHeight: 126, justifyContent: 'flex-end', width: '100%', maxWidth: 460, alignSelf: 'center' }}>
        {need ? <>
          <Button label={need.action} busy={busy} onPress={() => run(async () => { await resolveNeed(need.id); await rt.refreshPhone(true); await ensureTracking(rt); refresh(); })} />
          {need.tone === 'warn' ? <Button kind="plain" label="Más tarde" disabled={busy} onPress={() => { putLater(need.id); refresh(); }} /> : null}
        </> : wantsMap && has === false ? <>
          <Button icon="mapa" label="Preparar y entrar" onPress={() => { setAsked(true); prepareZone(rt.store, zone); }} />
          <View style={{ alignItems: 'center' }}><T soft>Baja el mapa una sola vez, hasta 50 MB</T></View>
          <Button kind="plain" label="Entrar sin bajar" onPress={() => { rt.store.set(MAP_LATER, Date.now()); refresh(); }} />
        </> : loading ? <Button kind="plain" label="Entrar mientras baja" onPress={go} /> : !boot && online ? <Button kind="plain" label="Reintentar" busy={busy} onPress={() => run(async () => { await rt.refreshBootstrap(); refresh(); })} /> : null}
      </View>
    </Animated.View>
  );
}
