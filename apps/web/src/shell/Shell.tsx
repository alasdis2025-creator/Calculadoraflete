import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router';
import { LogOut, Smartphone } from 'lucide-react';
import { Chat, ChatButton } from '../chat/Chat.tsx';
import { useNotices } from '../chat/useNotices.tsx';
import { DepartureNotices } from './Departures.tsx';
import { openChat, useOutboxRunner } from '../lib/chat.ts';
import { usePushSync } from '../lib/push.ts';
import { useFresh } from './useFresh.tsx';
import { useServer } from './useServer.tsx';
import { MENU, signOut } from './menu.ts';
import { PendingButton } from './PendingButton.tsx';
import { SendingGate } from './SendingGate.tsx';
import { TabBar } from './TabBar.tsx';
import { initials } from '../lib/format.ts';
import { ROLE } from '../lib/labels.ts';
import { useMapPref } from '../lib/mapview.ts';
import { useDashboard } from '../lib/queries.ts';
import { previewing } from '../lib/preview.ts';
import { sessionExpired, useMe } from '../lib/session.tsx';
import { tracker, useTracker } from '../lib/tracker.ts';
import { LinkDot } from '../ui/LinkDot.tsx';
import { usePhone } from '../ui/phone.ts';
import { Button, buttonClass, cx, Popover } from '../ui/kit.tsx';
import { slide, useIntro } from '../ui/motion.tsx';
import { play, soundDriving } from '../ui/sound.ts';

function Nav() {
  const me = useMe(), { pathname } = useLocation(), alerts = useDashboard(me.can('alerts.view')).data?.openAlerts;
  const box = useRef<HTMLElement>(null);
  const section = `/${pathname.split('/')[1] ?? ''}`;
  const move = (animate: boolean) => {
    const on = box.current?.querySelector<HTMLElement>('[aria-current="page"]'), pill = box.current?.querySelector<HTMLElement>('[data-pill]');
    if (pill) slide(pill, on ? { x: on.offsetLeft, width: on.offsetWidth } : null, animate);
  };
  useLayoutEffect(() => move(true), [section]);
  useEffect(() => { let first = true; const ro = new ResizeObserver(() => { if (first) first = false; else move(false); }); if (box.current) ro.observe(box.current); return () => ro.disconnect(); }, []);
  const items = MENU.filter((m) => me.can(m.need));
  if (items.length < 2) return null;
  return (
    <nav ref={box} aria-label="Secciones" className={cx('panel glass vidrio relative flex items-center gap-0.5 !rounded-[20px] p-1.5 angosto:!rounded-[18px]', section !== '/' && 'vidrio-suave')}>
      <span data-pill aria-hidden className="invisible absolute bottom-1.5 left-0 top-1.5 rounded-[14px] bg-linear-to-b from-brand-500 to-brand-700 shadow-pill angosto:rounded-xl" />
      {items.map(({ to, label, icon: Icon, wide }) => (
        <NavLink key={to} to={to} end={to === '/'} title={label} className={({ isActive }) => cx('group relative flex h-11 items-center gap-2.5 whitespace-nowrap rounded-[14px] px-4 text-body font-semibold transition-colors duration-200 min-[1320px]:px-5 min-[1320px]:text-sm angosto:h-10 angosto:rounded-xl angosto:px-3 max-[480px]:!px-2', wide && 'angosto:hidden', isActive ? 'text-white' : 'text-ink-700 hover:bg-white/55 hover:text-brand-700')}>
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
    <Popover label="Tu cuenta" align="right" className="w-60 p-4" button={({ props }) => <button type="button" {...props} aria-label={`Tu cuenta: ${me.fullName}`} title={me.fullName} className="panel glass vidrio grid h-12 w-12 angosto:h-10 angosto:w-10 place-items-center rounded-full max-[480px]:h-9 max-[480px]:w-9 text-meta font-semibold text-brand-700 hover:bg-brand-50">{initials(me.fullName)}<LinkDot className="!absolute right-[3px] top-[3px] angosto:right-px angosto:top-px" /></button>}>
      {(close) => <><p className="break-words text-sm font-semibold text-ink-900">{me.fullName}</p><p className="mb-3 text-meta text-ink-500">{ROLE[me.role]}</p>{me.can('preview.open') && !previewing && <Link to="/vista-movil" onClick={close} className={cx(buttonClass(), 'mb-2 w-full ancho:hidden')}><Smartphone size={15} aria-hidden />Vista móvil</Link>}<Button className="w-full" icon={<LogOut size={15} aria-hidden />} onClick={signOut}>Salir</Button></>}
    </Popover>
  );
}

/** Sigue el viaje en todas las pantallas: ir a Reportes o a Ajustes no apaga el GPS. */
/** Salir y llegar suenan una vez; manejando, lo demás se calla. */
function useTripSound() {
  const { trip, done, stored } = useTracker(), id = trip?.id ?? null, had = useRef(id), over = !!done || !!stored;
  useEffect(() => { soundDriving(!!id); if (id && !had.current) play('salir'); had.current = id; }, [id]);
  useEffect(() => { if (over) play('llegar'); }, [over]);
}
function useDriving() { const me = useMe(), drives = me.can('trips.start'); useEffect(() => { if (!drives) return; tracker.resume(me.id); return () => tracker.pause(sessionExpired()); }, [drives, me.id]); }

/** `onMap`: lo que se está viendo, que al cambiar de pantalla llega un instante después que la dirección. */
export function Shell({ children, onMap }: { children: ReactNode; onMap: boolean }) {
  const { dark, styleId } = useMapPref(), overDark = onMap && (dark || styleId === 'satelital'), phone = usePhone(), head = useRef<HTMLElement>(null);
  useIntro(head); useOutboxRunner(); useNotices(); useFresh(); useServer(); useDriving(); useTripSound();
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), chat = params.get('chat');
  usePushSync(useCallback((url: string) => { void navigate(url); }, [navigate]));
  // Enlace de una notificación: abre la conversación una sola vez.
  useEffect(() => { if (!chat) return; openChat(chat); /* La dirección de ahora: el mapa pudo sacar lo suyo recién. */ const now = new URLSearchParams(location.search); now.delete('chat'); setParams(now, { replace: true }); }, [chat, setParams]);
  return (
    <div className={cx('relative h-dvh overflow-hidden supports-[overflow:clip]:overflow-clip', onMap && dark && 'noche')}>
      <a href="#contenido" className="sr-only z-50 rounded-xl bg-white px-3 py-2 font-semibold focus:not-sr-only focus:absolute focus:left-3 focus:top-3">Ir al contenido</a>
      {/* Lo que se desplaza se desvanece antes de llegar al encabezado. */}
      {!onMap && !phone && <div aria-hidden className="pointer-events-none absolute left-0 right-2.5 top-0 z-10 h-[92px] bg-linear-to-b from-page from-80% to-transparent" />}
      {!phone && <header ref={head} className="pointer-events-none absolute inset-x-8 top-5 z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-3 max-[480px]:gap-2 angosto:inset-x-4 angosto:top-4 [&>*]:pointer-events-auto">
        <Link data-in="down" to="/" aria-label="ALAS Fleet, inicio" className={cx('flex items-center gap-3 justify-self-start rounded-lg transition-colors', overDark ? 'text-white' : 'text-brand-700')}>
          <img src="/logo-alas.png" alt="" width={315} height={100} className={cx('h-[30px] w-auto max-[480px]:h-[17px]', overDark && 'brightness-0 invert')} />
          <i aria-hidden className="h-6 w-px bg-current opacity-25 max-md:hidden ancho:max-[1300px]:hidden" /><span className="text-[26px] font-light leading-none tracking-[-.01em] max-md:hidden ancho:max-[1300px]:hidden">Fleet</span>
        </Link>
        <div data-in="down"><Nav /></div>
        <div data-in="down" className="flex items-center gap-2 justify-self-end max-[480px]:gap-1.5"><PendingButton short className="!h-12 angosto:!h-10" /><ChatButton /><UserMenu /></div>
      </header>}
      <main id="contenido" tabIndex={-1} className={cx('absolute inset-0 isolate outline-none', !onMap && 'overflow-y-auto pt-[92px] max-md:bottom-[var(--barra)] max-md:pt-[max(16px,env(safe-area-inset-top))]')}>{children}</main>
      {phone && <PendingButton className="!fixed right-4 bottom-[calc(var(--barra)+44px)] z-20" />}
      {phone && <TabBar onMap={onMap} />}
      <Chat /><DepartureNotices /><SendingGate />
    </div>
  );
}
