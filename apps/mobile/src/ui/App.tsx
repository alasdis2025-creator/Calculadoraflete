import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppError } from '../data/store.ts';
import { getRuntime } from '../platform/runtime.ts';
import type { Runtime } from '../platform/runtime.ts';
import { switchToNewDatabase } from '../platform/secure.ts';
import { ensureTracking, setupNotifications } from '../platform/tracking.ts';
import { checkUpdate } from '../platform/update.ts';
import { identifyMapRequests } from '../platform/offlineMap.ts';
import app from '../../app.json';
import { Button, confirm, Ctx, Enter, messageOf, Notice, Page, T, useAction } from './kit.tsx';
import type { AppCtx, Screen } from './kit.tsx';
import { Privacy } from './screens/access.tsx';
import { Login } from './screens/login.tsx';
import { Home } from './screens/home.tsx';
import { NewTrip } from './screens/new-trip.tsx';
import { ActiveTrip, FinishTrip, Incident } from './screens/active-trip.tsx';
import { History, Problems } from './screens/history.tsx';
import { Settings, OfflineMaps } from './screens/settings.tsx';
import { TrackMap } from './screens/track-map.tsx';

export function App() {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => { setError(null); getRuntime().then(setRt, setError); }, []);
  useEffect(() => { identifyMapRequests(app.expo.version); load(); setupNotifications().catch((e) => console.warn(e)); }, [load]);
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {rt ? <Main rt={rt} /> : error ? <DbProblem error={error} retry={load} /> : <Page title="ALAS FLEET" back={false}><T soft>Cargando…</T></Page>}
    </SafeAreaProvider>
  );
}

function Main({ rt }: { rt: Runtime }) {
  const [stack, setStack] = useState<Screen[]>([{ name: 'inicio' }]);
  const [, bump] = useState(0);
  const app = useMemo<AppCtx>(() => ({
    rt, go: (s) => setStack((x) => [...x, s]), back: () => setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)), home: () => setStack([{ name: 'inicio' }]), refresh: () => bump((n) => n + 1),
  }), [rt]);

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
      await rt.sync({ force: first });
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

  const user = rt.session?.user, screen = stack.at(-1)!;
  // Con un viaje en curso la sesión vencida no tapa la pantalla: se sigue registrando y se avisa.
  const content = !user || (!rt.session?.token && !rt.store.activeTrip()) ? <Login /> : !user.privacyAcceptedAt ? <Privacy /> : render(screen);
  // La primera pantalla no se mueve: ya la trae la apertura. El mapa tampoco, que en Android no acompaña a lo que lo contiene.
  const place = `${stack.length} ${screen.name}`, last = useRef({ place, depth: stack.length, from: 0 });
  if (last.current.place !== place) last.current = { place, depth: stack.length, from: screen.name === 'recorrido' ? 0 : stack.length >= last.current.depth ? 1 : -1 };
  return <Ctx.Provider value={app}><Enter key={place} from={last.current.from}>{content}</Enter></Ctx.Provider>;
}

function render(s: Screen) {
  switch (s.name) {
    case 'inicio': return <Home />;
    case 'nuevo': return <NewTrip />;
    case 'viaje': return <ActiveTrip />;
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
