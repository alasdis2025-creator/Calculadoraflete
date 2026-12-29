import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform } from 'react-native';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { ZONES } from '../../domain/zones.ts';
import { deleteZone, downloadedZones, downloadZone } from '../../platform/offlineMap.ts';
import type { ZoneState } from '../../platform/offlineMap.ts';
import { isPrecise } from '../../platform/phone.ts';
import { INSTALLED } from '../../platform/update.ts';
import { Button, Card, confirm, messageOf, Notice, Page, Row, T, useAction, useApp } from '../kit.tsx';

interface Checks { fg: boolean; precise: boolean; bg: boolean; notif: boolean; saver: boolean | null }
export function Settings() {
  const { rt, go, home, refresh } = useApp();
  const [st, setSt] = useState<Checks | null>(null);
  const [busy, run] = useAction();
  const read = useCallback(async () => {
    const [fg, bg, n, saver] = await Promise.all([Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync(), Notifications.getPermissionsAsync(), Platform.OS === 'android' ? Battery.isBatteryOptimizationEnabledAsync().catch(() => null) : null]);
    setSt({ fg: fg.granted, precise: fg.granted && isPrecise(fg), bg: bg.granted, notif: n.granted, saver });
  }, []);
  useEffect(() => { read().catch(() => {}); }, [read]);
  const act = (fn: () => Promise<unknown>) => () => run(async () => { await fn(); await read(); await rt.refreshPhone(); });
  /** Android deja de mostrar el cartel después de dos negativas: ahí solo queda la pantalla del sistema. */
  const ask = async (get: () => Promise<{ canAskAgain: boolean }>, request: () => Promise<unknown>) => ((await get()).canAskAgain ? request() : Linking.openSettings());

  return (
    <Page title="Ajustes">
      <Permission name="Ubicación precisa" why="mide los km" on={st?.precise} busy={busy} action={st?.fg ? 'Activar precisa' : 'Permitir ubicación'}
        onPress={act(() => (st?.fg ? Linking.openSettings() : ask(Location.getForegroundPermissionsAsync, Location.requestForegroundPermissionsAsync)))} />
      <Permission name="Ubicación siempre" why="evita cortes" on={st?.bg} busy={busy} disabled={!st?.fg} action="Permitir siempre"
        onPress={act(() => ask(Location.getBackgroundPermissionsAsync, Location.requestBackgroundPermissionsAsync))} />
      <Permission name="Notificaciones" why="avisan cortes" on={st?.notif} busy={busy} action="Permitir avisos"
        onPress={act(() => ask(Notifications.getPermissionsAsync, Notifications.requestPermissionsAsync))} />
      {Platform.OS === 'android' ? <Permission name="Batería sin límite" why="evita cierres" on={st ? st.saver === false : undefined} busy={busy} action="Quitar límite"
        onPress={act(() => Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings()))} /> : null}
      <Button kind="plain" label="Descargar mapas" onPress={() => go({ name: 'mapas' })} />
      <Button kind="plain" label="Ver rechazados" onPress={() => go({ name: 'problemas' })} />
      <Card>
        <Row label="Versión" value={INSTALLED.name} />
        <Row label="Equipo" value={rt.engine.deviceId().slice(0, 8)} />
        <Button kind="plain" label="Cerrar sesión" busy={busy} onPress={() => run(async () => {
          const n = rt.store.pendingCount();
          if (!(await confirm('¿Cerrar sesión?', n ? `${n} sin enviar. Quedan guardados.` : 'Para volver a entrar necesitás internet.', 'Cerrar sesión'))) return;
          await rt.logout(); home(); refresh();
        })} />
      </Card>
    </Page>
  );
}

/** `on` undefined: todavía no se leyó. */
function Permission({ name, why, on, action, onPress, busy, disabled }: { name: string; why: string; on: boolean | undefined; action: string; onPress: () => void; busy: boolean; disabled?: boolean }) {
  return <Card><Row label={`${name} · ${why}`} value={on === undefined ? '—' : on ? 'Sí' : 'Falta'} tone={on === undefined ? 'none' : on ? 'ok' : 'bad'} />{on === false ? <Button label={action} busy={busy} disabled={disabled} onPress={onPress} /> : null}</Card>;
}

export function OfflineMaps() {
  const { store } = useApp().rt;
  const [state, setState] = useState<Record<string, ZoneState> | null>(null);
  const [error, setError] = useState<string | null>(null), [active, setActive] = useState<string | null>(null);
  const [busy, run] = useAction();
  const read = useCallback(() => downloadedZones(store).then(setState, (e) => setError(messageOf(e))), [store]);
  useEffect(() => { void read(); }, [read]);
  return (
    <Page title="Mapas">
      <T soft>Usá wifi. Hasta 50 MB por zona.</T>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {ZONES.map((z) => {
        const s = state?.[z.id];
        return (
          <Card key={z.id}>
            <T bold>{z.name}</T><T soft>{z.detail}</T>
            {s ? <Row label={s.complete ? 'Descargada' : 'Incompleta'} value={s.complete ? `${(s.bytes / 1_048_576).toFixed(1)} MB` : `${Math.floor(s.percentage)} %`} tone={s.complete ? 'ok' : 'warn'} /> : null}
            {s?.stale ? <T tone="warn">Mapa viejo. Actualizalo.</T> : null}
            {s?.complete && !s.stale ? <Button kind="plain" label="Borrar zona" disabled={busy} onPress={() => run(async () => { await deleteZone(s.packId); await read(); })} />
              : <Button kind="plain" label={s ? 'Actualizar zona' : 'Descargar zona'} busy={active === z.id} disabled={busy} onPress={() => run(async () => {
                setError(null); setActive(z.id);
                try { await downloadZone(store, z, (p) => setState((x) => ({ ...x, [z.id]: p }))); } finally { setActive(null); await read(); }
              })} />}
          </Card>
        );
      })}
      <T soft>OpenFreeMap © OpenMapTiles · Datos © OpenStreetMap</T>
    </Page>
  );
}
