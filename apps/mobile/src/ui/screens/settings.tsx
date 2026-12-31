import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import type { NeedId } from '../../domain/ready.ts';
import { ZONES } from '../../domain/zones.ts';
import { deleteZone, downloadedZones } from '../../platform/offlineMap.ts';
import type { ZoneState } from '../../platform/offlineMap.ts';
import { autoStart } from '../../platform/notice.ts';
import { isPrecise } from '../../platform/phone.ts';
import { prepareZone, useJob } from '../../platform/prepare.ts';
import { resolveNeed } from '../../platform/setup.ts';
import { availableUpdate, INSTALLED, openUpdate } from '../../platform/update.ts';
import { play, setSound, soundOn } from '../../platform/sound.ts';
import type { IconName } from '../art.ts';
import { LinkDot, useLink } from '../link.tsx';
import { Badge, Button, Card, confirm, Icon, Item, messageOf, Notice, Page, T, useAction, useApp, useTheme } from '../kit.tsx';
import { Bar, Pop } from '../motion.tsx';

interface Checks { gps: boolean; fg: boolean; precise: boolean; bg: boolean; notif: boolean; saver: boolean | null; auto: boolean | null }
export function Settings() {
  const { rt, go, home, refresh } = useApp(), c = useTheme(), user = rt.session?.user, update = availableUpdate();
  const [st, setSt] = useState<Checks | null>(null), [sound, setOn] = useState(soundOn), up = useLink();
  const [busy, run] = useAction();
  const read = useCallback(async () => {
    const [gps, fg, bg, n, saver] = await Promise.all([Location.hasServicesEnabledAsync(), Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync(), Notifications.getPermissionsAsync(), Platform.OS === 'android' ? Battery.isBatteryOptimizationEnabledAsync().catch(() => null) : null]);
    setSt({ gps, fg: fg.granted, precise: fg.granted && isPrecise(fg), bg: bg.granted, notif: n.granted, saver, auto: autoStart() });
  }, []);
  useEffect(() => { read().catch(() => {}); }, [read]);
  const fix = (id: NeedId) => () => run(async () => { await resolveNeed(id); await read(); await rt.refreshPhone(true); });
  const checks: [IconName, string, boolean | undefined, NeedId][] = [
    ['gps', 'GPS encendido', st?.gps, 'GPS'], ['precisa', 'Ubicación precisa', st?.precise, st?.fg ? 'PRECISION' : 'PERMISO'], ['siempre', 'En segundo plano', st?.bg, st?.fg === false ? 'PERMISO' : 'SIEMPRE'], ['avisos', 'Notificación del viaje', st?.notif, 'AVISOS'],
    ...(Platform.OS === 'android' ? [['bateria', 'Batería sin límite', st ? st.saver === false : undefined, 'BATERIA'] as [IconName, string, boolean | undefined, NeedId]] : []),
    // Android no deja leer cómo quedó: solo si ya se pasó por esa pantalla.
    ...(st && st.auto !== null ? [['actualizar', 'Inicio automático', st.auto, 'INICIO'] as [IconName, string, boolean | undefined, NeedId]] : []),
  ];
  return (
    <Page title="Ajustes" tab>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}><Text maxFontSizeMultiplier={1} style={{ color: c.onPrimary, fontSize: 24, fontWeight: '600' }}>{user?.fullName.trim().charAt(0).toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}><T big>{user?.fullName ?? ''}</T><T soft>{rt.bootstrap()?.driver.providerName ?? user?.username ?? ''}</T></View>
        </View>
      </Card>
      {update && !rt.store.activeTrip() ? <Card><Item icon="actualizar" tone="ok" label={`Versión nueva ${update.versionName}`} note={update.notes} last /><Button label="Actualizar" busy={busy} onPress={() => run(async () => { await openUpdate(); })} /></Card> : null}
      <Card style={{ paddingVertical: 6 }}>
        {checks.map(([icon, label, on, id], n) => <Item key={label} icon={icon} label={label} tone={on === false ? 'warn' : 'none'} last={n === checks.length - 1} onPress={on === false && !busy ? fix(id) : undefined}
          end={on === undefined ? <ActivityIndicator color={c.link} /> : on ? <Pop delay={n * 60}><View accessible accessibilityLabel="Activo" style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#1D8FD1', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={17} color="#FFFFFF" /></View></Pop> : <Text style={{ color: c.warn, fontSize: 16, fontWeight: '600' }}>Activar</Text>} />)}
      </Card>
      <Card style={{ paddingVertical: 6 }}>
        <Item icon="siempre" label="Servidor" note={up === false ? 'Todo queda guardado' : null} end={up === null ? <ActivityIndicator color={c.link} /> : <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}><LinkDot /><T soft>{up ? 'En línea' : 'Apagado'}</T></View>} />
        <Item icon="avisos" label="Sonidos" onPress={() => { if (sound) play('apagar'); setSound(!sound); setOn(!sound); }} end={<T bold tone={sound ? 'ok' : undefined}>{sound ? 'Sí' : 'No'}</T>} />
        <Item icon="mapa" label="Mapas sin internet" onPress={() => go({ name: 'mapas' })} />
        <Item icon="enviar" label="Envíos rechazados" onPress={() => go({ name: 'problemas' })} last />
      </Card>
      <Button kind="plain" icon="salir" label="Cerrar sesión" busy={busy} onPress={() => run(async () => {
        const n = rt.store.pendingCount();
        if (!(await confirm('¿Cerrar sesión?', n ? 'Tus repartos quedan guardados.' : 'Volvés a entrar con tu contraseña.', 'Cerrar sesión'))) return;
        await rt.logout(); home(); refresh();
      })} />
      <View style={{ alignItems: 'center' }}><T soft>Versión {INSTALLED.name} · Equipo {rt.engine.deviceId().slice(0, 8)}</T></View>
    </Page>
  );
}

export function OfflineMaps() {
  const { store } = useApp().rt, c = useTheme(), job = useJob();
  const [state, setState] = useState<Record<string, ZoneState> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useAction(), loading = job?.state === 'BAJANDO' ? job : null;
  const read = useCallback(() => downloadedZones(store).then(setState, (e) => setError(messageOf(e))), [store]);
  useEffect(() => { void read(); }, [read, job?.state]);
  return (
    <Page title="Mapas sin internet">
      <T soft>Con wifi, hasta 50 MB por zona.</T>
      {error || job?.state === 'FALLO' ? <Notice tone="bad">{error ?? 'Descarga incompleta. Probá de nuevo.'}</Notice> : null}
      {ZONES.map((z) => {
        const s = state?.[z.id], now = loading?.zone.id === z.id ? loading : null, ok = s?.complete && !s.stale;
        return (
          <Card key={z.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Badge name={ok ? 'check' : 'mapa'} tone={ok ? 'ok' : 'none'} />
              <View style={{ flex: 1 }}><T bold>{z.name}</T><T soft tone={s?.stale ? 'warn' : undefined}>{now ? `Bajando ${Math.floor(now.pct)}%` : s?.stale ? 'Mapa viejo. Actualizalo.' : s?.complete ? `${(s.bytes / 1_048_576).toFixed(1).replace('.', ',')} MB` : s ? 'Incompleta' : z.detail}</T></View>
              {now ? null : ok ? <Button kind="plain" label="Borrar" disabled={busy || !!loading} style={{ minHeight: 48, paddingHorizontal: 16 }} onPress={() => run(async () => { await deleteZone(s!.packId); await read(); })} />
                : <Button kind="plain" label={s ? 'Actualizar' : 'Bajar'} disabled={busy || !!loading} style={{ minHeight: 48, paddingHorizontal: 16 }} onPress={() => { setError(null); prepareZone(store, z); }} />}
            </View>
            {now ? <Bar value={now.pct / 100} color={c.link} track={c.tint} /> : null}
          </Card>
        );
      })}
      <T soft>OpenFreeMap © OpenMapTiles · Datos © OpenStreetMap</T>
    </Page>
  );
}
