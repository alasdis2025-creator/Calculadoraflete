import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Image, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppError } from '../data/store.ts';
import { isOffice, panelOpen } from '../domain/panel.ts';
import { getRuntime } from '../platform/runtime.ts';
import type { Runtime } from '../platform/runtime.ts';
import { switchToNewDatabase } from '../platform/secure.ts';
import { play, setupSound, soundDriving } from '../platform/sound.ts';
import { ensureTracking, setupNotifications } from '../platform/tracking.ts';
import { availableUpdate, checkUpdate } from '../platform/update.ts';
import { identifyMapRequests } from '../platform/offlineMap.ts';
import app from '../../app.json';
import { Button, confirm, Ctx, messageOf, Notice, Page, T, useAction, useTheme } from './kit.tsx';
import type { AppCtx, BarState, Draft, Screen } from './kit.tsx';
import { Enter, Rise } from './motion.tsx';
import { Office } from './office.tsx';
import { Sending } from './sending.tsx';
import { TabBar } from './tabs.tsx';
import { Privacy } from './screens/access.tsx';
import { Login } from './screens/login.tsx';
import { Drive } from './screens/drive.tsx';
import { Done, FinishTrip, Incident } from './screens/active-trip.tsx';
import { History, Problems } from './screens/history.tsx';
import { Settings, OfflineMaps } from './screens/settings.tsx';
import { TrackMap } from './screens/track-map.tsx';

export function App() {
  const [rt, setRt] = useState<Runtime | null>(null);
  useEffect(() => { if (rt) setupSound(rt.store); }, [rt]);
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => { setError(null); getRuntime().then(setRt, setError); }, []);
  useEffect(() => { identifyMapRequests(app.expo.version); load(); setupNotifications().catch((e) => console.warn(e)); }, [load]);
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {rt ? <Main rt={rt} /> : error ? <DbProblem error={error} retry={load} /> : <Splash />}
    </SafeAreaProvider>
  );
}

const Splash = () => <View style={{ flex: 1, backgroundColor: useTheme().bg, alignItems: 'center', justifyContent: 'center' }}><Rise><Image source={require('../../assets/logo.png')} style={{ width: 158, height: 50 }} resizeMode="contain" accessibilityLabel="ALAS FLEET" /></Rise></View>;

function Main({ rt }: { rt: Runtime }) {
  const [stack, setStack] = useState<Screen[]>([{ name: 'inicio' }]);
  const [, bump] = useState(0), [bar, setBar] = useState<BarState>({ middle: 'iniciar', busy: false, hidden: true }), onBar = useRef<AppCtx['onBar']['current']>(null);
  const draft = useRef<Draft>({ truckId: null, to: null, planned: null, odo: '' }).current;
  const app = useMemo<AppCtx>(() => ({
    rt, draft, setBar, onBar, go: (s) => setStack((x) => [...x, s]), back: () => setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)), home: () => setStack([{ name: 'inicio' }]), refresh: () => bump((n) => n + 1),
  }), [rt, draft]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (stack.length < 2) return false; app.back(); return true; });
    return () => sub.remove();
  }, [stack.length, app]);

  // Con la app a la vista: revisa permisos, GPS y red, sostiene el seguimiento y envía lo pendiente.
  useEffect(() => {
    let going = false;
    const round = async (first: boolean) => {
      if (AppState.currentState !== 'active' || (going && !first)) return;
      going = true;
      try { await rt.refreshPhone(true); await ensureTracking(rt); } catch (e) { console.warn('seguimiento', e); }
      bump((n) => n + 1); // el teléfono ya se leyó: no espera a la red
      const back = await rt.checkLink(); await rt.confirm();
      await rt.sync({ force: first || back });
      await rt.freshen(first);
      if (!rt.store.activeTrip()) await checkUpdate().catch(() => {});
      going = false;
      bump((n) => n + 1);
    };
    void round(true);
    const timer = setInterval(() => void round(false), 10_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void round(true); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [rt]);

  const user = rt.session?.user, screen = stack.at(-1)!, over = stack.length > 1;
  // Lo que eligió un conductor no le queda al siguiente.
  useEffect(() => { Object.assign(draft, { truckId: null, to: null, planned: null, odo: '' }); }, [user?.id, draft]);
  // Con un viaje en curso la sesión vencida no tapa la pantalla: se sigue registrando y se avisa.
  const gate = !user || isOffice(user) || (!rt.session?.token && !rt.session?.offline && !rt.store.activeTrip()) ? <Login /> : !user.privacyAcceptedAt ? <Privacy /> : null;
  const tab = screen.name === 'historial' || screen.name === 'ajustes' ? screen.name : 'inicio', trip = rt.store.activeTrip() !== null, had = useRef(trip);
  // Salir y llegar suenan una vez; manejando, los toques se callan.
  useEffect(() => { soundDriving(trip); if (trip !== had.current) play(trip ? 'salir' : 'llegar'); had.current = trip; }, [trip]);
  // El mapa no se mueve con la pantalla: en Android no acompaña a lo que lo contiene.
  const place = `${stack.length} ${screen.name}`, last = useRef({ place, depth: stack.length, from: 0 });
  if (last.current.place !== place) last.current = { place, depth: stack.length, from: screen.name === 'recorrido' ? 0 : stack.length >= last.current.depth ? 1 : -1 };
  if (user && isOffice(user) && panelOpen(rt.session, Date.now())) return <Ctx.Provider value={app}><Office key={user.id} /></Ctx.Provider>;
  if (gate) return <Ctx.Provider value={app}>{gate}</Ctx.Provider>;
  // El mapa del conductor queda abajo mientras se mira otra cosa: volver es instantáneo. Solo se suelta si la otra pantalla trae el suyo, para no tener dos.
  return (
    <Ctx.Provider value={app}>
      <View style={{ flex: 1 }}>
        {screen.name === 'recorrido' ? null : <Drive key={user!.id} shown={!over} />}
        {over ? <View style={StyleSheet.absoluteFill}><Enter key={place} from={last.current.from}>{render(screen)}</Enter></View> : null}
        {(over ? tab !== 'inicio' : !bar.hidden) ? <TabBar at={tab} middle={over ? (trip ? 'finalizar' : 'iniciar') : bar.middle} busy={!over && bar.busy} trip={trip} update={Boolean(availableUpdate())}
          onTab={(t) => { if (t === 'inicio') app.home(); else if (t === 'camiones') { app.home(); onBar.current?.('camiones'); } else if (t === 'incidencia') app.go({ name: 'incidencia' }); else if (t !== tab) setStack([{ name: 'inicio' }, { name: t }]); }}
          onMiddle={() => { if (over) app.home(); onBar.current?.('medio'); }} /> : null}
        <Sending />
      </View>
    </Ctx.Provider>
  );
}

function render(s: Screen) {
  switch (s.name) {
    case 'inicio': return null;
    case 'listo': return <Done tripId={s.tripId} />;
    case 'incidencia': return <Incident />;
    case 'finalizar': return <FinishTrip />;
    case 'historial': return <History />;
    case 'problemas': return <Problems />;
    case 'ajustes': return <Settings />;
    case 'sesion': return <Login again />;
    case 'mapas': return <OfflineMaps />;
    case 'recorrido': return <TrackMap tripId={s.tripId} />;
  }
}

function DbProblem({ error, retry }: { error: unknown; retry: () => void }) {
  const [busy, run] = useAction();
  const unreadable = error instanceof AppError && error.code === 'BASE_ILEGIBLE';
  return (
    <Page title="No se pudo abrir" back={false}>
      <Notice tone="bad">{messageOf(error)}</Notice>
      <T>Avisá a la oficina.</T>
      <Button label="Reintentar" onPress={retry} />
      {unreadable ? <Button kind="plain" label="Empezar de nuevo" busy={busy} onPress={() => run(async () => {
        if (!(await confirm('¿Empezar de nuevo?', 'Los viajes sin enviar quedan sin leer.', 'Empezar'))) return;
        await switchToNewDatabase(); retry();
      })} /> : null}
    </Page>
  );
}
