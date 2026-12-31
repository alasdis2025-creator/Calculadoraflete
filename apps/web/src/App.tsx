import { Component, lazy, Suspense, useEffect, useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api.ts';
import { can, homeFor, type Action } from './lib/perms.ts';
import { app } from './lib/in-app.ts';
import { previewing } from './lib/preview.ts';
import { keepSeeing, restore } from './lib/last-seen.ts';
import { currentUser, MeProvider, logout, refreshMe, useMe, useSession } from './lib/session.tsx';
import type { Me } from './lib/types.ts';
import { DOWNLOAD, INSTALL_PATH } from './lib/release.ts';
import { Install } from './screens/Install.tsx';
import { Login } from './screens/Login.tsx';
import { MENU } from './shell/menu.ts';
import { Shell } from './shell/Shell.tsx';
import { Button, buttonClass, Empty, Loading } from './ui/kit.tsx';
import { Tips } from './ui/Tips.tsx';
import { Toasts } from './ui/toast.tsx';
import { turnPage } from './ui/motion.tsx';

/** La sección se llamaba Liquidaciones: los enlaces guardados siguen andando. */
function OldPayments() {
  const { id } = useParams(), { search } = useLocation();
  return <Navigate to={id ? `/pagos/${id}` : `/pagos${search.replace('ver=pendientes', 'ver=armar')}`} replace />;
}
/** Pantallas que se bajan aparte. `fetch` las trae antes de entrar; ya traídas, se dibujan de una, sin pasar por "cargando". */
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K): ComponentType & { fetch: () => Promise<unknown> } {
  let Ready: ComponentType | null = null;
  const fetch = () => load().then((m) => { Ready = m[name]; }), Later = lazy<ComponentType>(() => load().then((m) => ({ default: m[name] })));
  function Page() { const [ready] = useState(() => Ready !== null); return ready && Ready ? <Ready /> : <Later />; }
  return Object.assign(Page, { fetch });
}
const Control = page(() => import('./screens/Control.tsx'), 'Control');
const Trips = page(() => import('./screens/Trips.tsx'), 'Trips');
const TripPage = page(() => import('./screens/TripPage.tsx'), 'TripPage');
const Reports = page(() => import('./screens/Reports.tsx'), 'Reports');
const Settlements = page(() => import('./screens/Settlements.tsx'), 'Settlements');
const SettlementPage = page(() => import('./screens/SettlementPage.tsx'), 'SettlementPage');
const Alerts = page(() => import('./screens/Alerts.tsx'), 'Alerts');
const Audit = page(() => import('./screens/Audit.tsx'), 'Audit');
const PhoneView = page(() => import('./screens/PhoneView.tsx'), 'PhoneView');
const Account = page(() => import('./screens/account/Account.tsx'), 'Account');
const SettingsPage = page(() => import('./screens/settings/SettingsPage.tsx'), 'SettingsPage');

/** A qué pantalla lleva una dirección. Los filtros, los apartados y pasar de un viaje a otro no cambian de pantalla. */
const screenOf = (path: string) => { const [, a = '', b] = path.split('/'); return b && a !== 'ajustes' ? `${a}/x` : a; };
const SCREENS: Record<string, { fetch: () => Promise<unknown> }[]> = { '': [Control], viajes: [Trips], 'viajes/x': [TripPage], reportes: [Reports], pagos: [Settlements], 'pagos/x': [SettlementPage], alertas: [Alerts], auditoria: [Audit], 'vista-movil': [PhoneView], ajustes: [SettingsPage, Account] };
const fetched = new Map<string, Promise<unknown>>();
function bring(path: string): Promise<unknown> {
  const key = screenOf(path), had = fetched.get(key);
  if (had) return had;
  const p = Promise.all((SCREENS[key] ?? []).map((s) => s.fetch()));
  fetched.set(key, p); p.catch(() => fetched.delete(key));
  return p;
}
/** Con la primera pantalla ya quieta trae las demás, de a una. Al apuntar un enlace, esa va primero. */
function useAhead(paths: string) {
  useEffect(() => {
    let on = true;
    const start = setTimeout(() => { void (async () => { for (const p of paths.split(' ')) { if (!on) return; await new Promise((r) => { if ('requestIdleCallback' in window) requestIdleCallback(r, { timeout: 4_000 }); else setTimeout(r, 300); }); await bring(p).catch(() => {}); } })(); }, 3_500);
    const point = (e: Event) => { const a = (e.target as Element | null)?.closest?.('a[href^="/"]'); if (a) void bring((a.getAttribute('href') ?? '').split('?')[0]!).catch(() => {}); };
    addEventListener('pointerover', point, { passive: true }); addEventListener('focusin', point);
    return () => { on = false; clearTimeout(start); removeEventListener('pointerover', point); removeEventListener('focusin', point); };
  }, [paths]);
}
/** La dirección que se ve: al cambiar de pantalla, la anterior se despide mientras se trae la nueva. */
function useTurn() {
  const now = useLocation(), [shown, setShown] = useState(now), same = screenOf(shown.pathname) === screenOf(now.pathname);
  // Sigue a la dirección mientras es la misma pantalla: al irse tiene que quedar la última, no la de entrada.
  if (same && shown !== now) setShown(now);
  useLayoutEffect(() => (same ? undefined : turnPage(document.querySelector('main > *'), bring(now.pathname), () => setShown(now))), [same, now]);
  return same ? now : shown;
}

const newClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      // Aunque el equipo diga que no hay red se intenta: si falla, se sabe y se muestra lo último.
      staleTime: 15_000, refetchOnWindowFocus: true, networkMode: 'always',
      // Solo se repite lo que puede arreglarse solo: la red o el servidor, no un permiso ni un dato mal puesto.
      retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500),
    },
    mutations: { retry: false },
  },
});
let client = newClient();
let owner: string | null = null, unwatch: (() => void) | null = null;
/** Cada persona arranca con la memoria vacía: lo que vio otro usuario en la misma computadora no queda. */
function clientFor(user: Me): QueryClient {
  if (owner !== user.id) {
    unwatch?.(); client.clear(); client = newClient(); owner = user.id;
    if (!previewing) { restore(client, user); unwatch = keepSeeing(client, user, () => currentUser() === user.id); }
  }
  return client;
}

function Guard({ need, children }: { need: Action; children: ReactNode }) {
  const me = useMe();
  return me.can(need) ? children : <Navigate to={homeFor(me.role)} replace />;
}

/** Los avisos acompañan: si uno falla, la pantalla de trabajo sigue. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? null : this.props.children; }
}
class Boundary extends Component<{ children: ReactNode; at: string }, { failed: boolean; at: string }> {
  override state = { failed: false, at: this.props.at };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(p: { at: string }, s: { failed: boolean; at: string }) { return p.at === s.at ? null : { failed: false, at: p.at }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <div className="card m-4"><Empty title="No se pudo abrir"><Button kind="primary" onClick={() => location.reload()}>Recargar</Button></Empty></div>;
  }
}

function Screens() {
  const me = useMe(), at = useTurn(), { pathname } = at;
  useAhead(MENU.filter((m) => me.can(m.need)).map((m) => m.to).join(' '));
  useEffect(() => { void refreshMe(); }, []);
  useEffect(() => { document.querySelector('main')?.scrollTo(0, 0); }, [pathname]);
  if (homeFor(me.role) === '/sin-acceso') return (
    <main className="grid h-dvh place-items-center p-4"><div className="card max-w-md"><Empty title="Usá la app del teléfono"><div className="flex gap-2"><a href={DOWNLOAD} download className={buttonClass('primary')}>Descargar</a><Button onClick={() => { void logout(); }}>Cerrar sesión</Button></div></Empty></div></main>
  );
  return (
    <Shell onMap={pathname === '/'}>
      <Boundary at={pathname}>
        <Suspense fallback={<div className="card mx-8 angosto:mx-4"><Loading /></div>}>
          <Routes location={at}>
            <Route path="/" element={<Guard need="live.view"><Control /></Guard>} />
            <Route path="/viajes" element={<Guard need="trips.view"><Trips /></Guard>} />
            <Route path="/viajes/:id" element={<Guard need="trips.view"><TripPage /></Guard>} />
            <Route path="/reportes" element={<Guard need="reports.view"><Reports /></Guard>} />
            <Route path="/pagos" element={<Guard need="settlements.view"><Settlements /></Guard>} />
            <Route path="/pagos/:id" element={<Guard need="settlements.view"><SettlementPage /></Guard>} />
            <Route path="/liquidaciones/:id?" element={<OldPayments />} />
            <Route path="/alertas" element={<Guard need="alerts.view"><Alerts /></Guard>} />
            <Route path="/auditoria" element={<Guard need="audit.view"><Audit /></Guard>} />
            {!previewing && <Route path="/vista-movil" element={<Guard need="preview.open"><PhoneView /></Guard>} />}
            <Route path="/ajustes/:section?" element={<Guard need="settings.view">{me.can('own.edit') ? <Account /> : <SettingsPage />}</Guard>} />
            <Route path="*" element={<Navigate to={homeFor(me.role)} replace />} />
          </Routes>
        </Suspense>
      </Boundary>
    </Shell>
  );
}

export function App() {
  return location.pathname === INSTALL_PATH ? <Install /> : <Panel />;
}
function Panel() {
  const session = useSession();
  if (!session) return previewing || app ? null : <Login />;
  return (
    <QueryClientProvider client={clientFor(session.user)} key={session.user.id}>
      <MeProvider user={session.user}><BrowserRouter><Screens /></BrowserRouter><Quiet><Toasts /><Tips /></Quiet></MeProvider>
    </QueryClientProvider>
  );
}
