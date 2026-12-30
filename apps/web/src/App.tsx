import { Component, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api.ts';
import { can, homeFor, type Action } from './lib/perms.ts';
import { previewing } from './lib/preview.ts';
import { MeProvider, logout, refreshMe, useMe, useSession } from './lib/session.tsx';
import type { Me } from './lib/types.ts';
import { DOWNLOAD, INSTALL_PATH } from './lib/release.ts';
import { Install } from './screens/Install.tsx';
import { Login } from './screens/Login.tsx';
import { Shell } from './shell/Shell.tsx';
import { Button, buttonClass, Empty, Loading } from './ui/kit.tsx';
import { Tips } from './ui/Tips.tsx';
import { Toasts } from './ui/toast.tsx';

/** La sección se llamaba Liquidaciones: los enlaces guardados siguen andando. */
function OldPayments() {
  const { id } = useParams(), { search } = useLocation();
  return <Navigate to={id ? `/pagos/${id}` : `/pagos${search.replace('ver=pendientes', 'ver=armar')}`} replace />;
}
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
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

const newClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000, refetchOnWindowFocus: true,
      // Solo se repite lo que puede arreglarse solo: la red o el servidor, no un permiso ni un dato mal puesto.
      retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500),
    },
    mutations: { retry: false },
  },
});
let client = newClient();
let owner: string | null = null;
/** Cada persona arranca con la memoria vacía: lo que vio otro usuario en la misma computadora no queda. */
function clientFor(user: Me): QueryClient {
  if (owner !== user.id) { client.clear(); client = newClient(); owner = user.id; }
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
  const me = useMe(), { pathname } = useLocation();
  useEffect(() => { void refreshMe(); }, []);
  useEffect(() => { document.querySelector('main')?.scrollTo(0, 0); }, [pathname]);
  if (homeFor(me.role) === '/sin-acceso') return (
    <main className="grid h-dvh place-items-center p-4"><div className="card max-w-md"><Empty title="Usá la app del teléfono"><div className="flex gap-2"><a href={DOWNLOAD} download className={buttonClass('primary')}>Descargar</a><Button onClick={() => { void logout(); }}>Cerrar sesión</Button></div></Empty></div></main>
  );
  return (
    <Shell>
      <Boundary at={pathname}>
        <Suspense fallback={<div className="card mx-8 angosto:mx-4"><Loading /></div>}>
          <Routes>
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
  if (!session) return previewing ? null : <Login />;
  return (
    <QueryClientProvider client={clientFor(session.user)} key={session.user.id}>
      <MeProvider user={session.user}><BrowserRouter><Screens /></BrowserRouter><Quiet><Toasts /><Tips /></Quiet></MeProvider>
    </QueryClientProvider>
  );
}
