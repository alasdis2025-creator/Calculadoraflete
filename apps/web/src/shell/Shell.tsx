import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Bell, FileText, LogOut, Map as MapIcon, ScrollText, Settings, Smartphone, Truck } from 'lucide-react';
import { Chat, ChatButton } from '../chat/Chat.tsx';
import { useNotices } from '../chat/useNotices.tsx';
import { DepartureNotices } from './Departures.tsx';
import { openChat, useOutboxRunner } from '../lib/chat.ts';
import { leavePush, usePushSync } from '../lib/push.ts';
import { PushSettings } from './PushSettings.tsx';
import { initials } from '../lib/format.ts';
import { ROLE } from '../lib/labels.ts';
import { useMapPref } from '../lib/mapview.ts';
import type { Action } from '../lib/perms.ts';
import { useDashboard } from '../lib/queries.ts';
import { previewing, READ_ONLY } from '../lib/preview.ts';
import { logout, useMe } from '../lib/session.tsx';
import { toast } from '../ui/toast.tsx';
import { Button, buttonClass, cx, Popover } from '../ui/kit.tsx';
import { gsap, reduced, useGSAP, useIntro } from '../ui/motion.tsx';

/** `wide`: solo en la computadora; en el teléfono está en "Tu cuenta". */
const MENU: { to: string; label: string; need: Action; icon: typeof Bell; wide?: boolean }[] = [
  { to: '/', label: 'Centro de control', need: 'live.view', icon: MapIcon }, { to: '/viajes', label: 'Viajes', need: 'trips.view', icon: Truck },
  { to: '/reportes', label: 'Reportes', need: 'reports.view', icon: FileText }, { to: '/alertas', label: 'Alertas', need: 'alerts.view', icon: Bell },
  { to: '/auditoria', label: 'Auditoría', need: 'audit.view', icon: ScrollText },
  { to: '/vista-movil', label: 'Vista móvil', need: 'preview.open', icon: Smartphone, wide: true }, { to: '/ajustes', label: 'Ajustes', need: 'catalog.view', icon: Settings },
];

function Nav() {
  const me = useMe(), { pathname } = useLocation(), alerts = useDashboard(me.can('alerts.view')).data?.openAlerts;
  const box = useRef<HTMLElement>(null), placed = useRef(false);
  const section = `/${pathname.split('/')[1] ?? ''}`;
  const move = (animate: boolean) => {
    const on = box.current?.querySelector<HTMLElement>('[aria-current="page"]'), pill = box.current?.querySelector<HTMLElement>('[data-pill]');
    if (!pill) return;
    if (!on) { gsap.set(pill, { autoAlpha: 0 }); return; }
    const to = { x: on.offsetLeft, width: on.offsetWidth, autoAlpha: 1 };
    if (animate && placed.current && !reduced()) gsap.to(pill, { ...to, duration: 0.5, ease: 'back.out(1.15)', overwrite: true }); else gsap.set(pill, { ...to, overwrite: true });
    placed.current = true;
  };
  useGSAP(() => move(true), { dependencies: [section] });
  useEffect(() => { const ro = new ResizeObserver(() => move(false)); if (box.current) ro.observe(box.current); return () => ro.disconnect(); }, []);
  const items = MENU.filter((m) => me.can(m.need) && !(previewing && m.need === 'preview.open'));
  if (items.length < 2) return null;
  return (
    <nav ref={box} aria-label="Secciones" className="panel glass relative flex items-center gap-0.5 !rounded-[22px] p-2 angosto:!rounded-[18px] angosto:p-1.5">
      <span data-pill aria-hidden className="invisible absolute bottom-2 left-0 top-2 rounded-2xl bg-linear-to-b from-brand-500 to-brand-700 shadow-pill angosto:bottom-1.5 angosto:top-1.5 angosto:rounded-xl" />
      {items.map(({ to, label, icon: Icon, wide }) => (
        <NavLink key={to} to={to} end={to === '/'} title={label} className={({ isActive }) => cx('group relative flex h-12 items-center gap-2.5 whitespace-nowrap rounded-2xl px-4 text-body font-semibold transition-colors duration-200 min-[1320px]:px-5 min-[1320px]:text-sm angosto:h-10 angosto:rounded-xl angosto:px-3 max-[480px]:!px-2', wide && 'angosto:hidden', isActive ? 'text-white' : 'text-ink-600 hover:bg-tint hover:text-brand-700')}>
          <Icon size={19} strokeWidth={1.9} aria-hidden className="shrink-0 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:-translate-y-px group-hover:scale-110" /><span className={cx('angosto:sr-only', wide && 'max-[1500px]:sr-only')}>{label}</span>
          {to === '/alertas' && !!alerts && <span className="rounded-full bg-red-600 px-1.5 text-caption font-bold tabular-nums text-white ring-1 ring-white/60">{alerts > 99 ? '99+' : alerts}<span className="sr-only"> sin resolver</span></span>}
        </NavLink>
      ))}
    </nav>
  );
}

function UserMenu() {
  const me = useMe();
  return (
    <Popover label="Tu cuenta" align="right" className="w-60 p-4" button={({ props }) => <button type="button" {...props} aria-label={`Tu cuenta: ${me.fullName}`} title={me.fullName} className="panel grid h-12 w-12 angosto:h-10 angosto:w-10 place-items-center rounded-full max-[480px]:h-9 max-[480px]:w-9 text-meta font-semibold text-brand-700 hover:bg-brand-50">{initials(me.fullName)}</button>}>
      {(close) => <><p className="break-words text-sm font-semibold text-ink-900">{me.fullName}</p><p className="mb-3 text-meta text-ink-500">{ROLE[me.role]}</p>{!me.can('catalog.view') && <PushSettings className="mb-3 border-y border-ink-100 py-1.5" />}{me.can('preview.open') && !previewing && <Link to="/vista-movil" onClick={close} className={cx(buttonClass(), 'mb-2 w-full ancho:hidden')}><Smartphone size={15} aria-hidden />Vista móvil</Link>}<Button className="w-full" icon={<LogOut size={15} aria-hidden />} onClick={() => { if (previewing) toast(READ_ONLY); else void leavePush().then(logout); }}>Salir</Button></>}
    </Popover>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const onMap = useLocation().pathname === '/', { dark } = useMapPref(), head = useRef<HTMLElement>(null);
  useIntro(head); useOutboxRunner(); useNotices();
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), chat = params.get('chat');
  usePushSync(useCallback((url: string) => { void navigate(url); }, [navigate]));
  // Enlace de una notificación: abre la conversación una sola vez.
  useEffect(() => { if (!chat) return; openChat(chat); /* La dirección de ahora: el mapa pudo sacar lo suyo recién. */ const now = new URLSearchParams(location.search); now.delete('chat'); setParams(now, { replace: true }); }, [chat, setParams]);
  return (
    <div className={cx('relative h-dvh overflow-hidden', onMap && dark && 'noche')}>
      <a href="#contenido" className="sr-only z-50 rounded-xl bg-white px-3 py-2 font-semibold focus:not-sr-only focus:absolute focus:left-3 focus:top-3">Ir al contenido</a>
      {/* Lo que se desplaza se desvanece antes de llegar al encabezado. */}
      {!onMap && <div aria-hidden className="pointer-events-none absolute left-0 right-2.5 top-0 z-10 h-[92px] bg-linear-to-b from-page from-80% to-transparent" />}
      <header ref={head} className="pointer-events-none absolute inset-x-8 top-5 z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-3 max-[480px]:gap-2 angosto:inset-x-4 angosto:top-4 [&>*]:pointer-events-auto">
        <Link data-in="down" to="/" aria-label="ALAS Fleet, inicio" className={cx('flex items-center gap-3 justify-self-start rounded-lg transition-colors', onMap && dark ? 'text-white' : 'text-brand-700')}>
          <img src="/logo-alas.png" alt="" width={315} height={100} className={cx('h-[30px] w-auto max-[480px]:h-[17px]', onMap && dark && 'brightness-0 invert')} />
          <i aria-hidden className="h-6 w-px bg-current opacity-25 max-md:hidden ancho:max-[1300px]:hidden" /><span className="text-[26px] font-light leading-none tracking-[-.01em] max-md:hidden ancho:max-[1300px]:hidden">Fleet</span>
        </Link>
        <div data-in="down"><Nav /></div>
        <div data-in="down" className="flex items-center gap-2 justify-self-end max-[480px]:gap-1.5"><ChatButton /><UserMenu /></div>
      </header>
      <main id="contenido" tabIndex={-1} className={cx('absolute inset-0 isolate outline-none', !onMap && 'overflow-y-auto pt-[92px]')}>{children}</main>
      <Chat /><DepartureNotices />
    </div>
  );
}
