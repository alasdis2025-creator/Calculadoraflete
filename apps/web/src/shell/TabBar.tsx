// Menú de abajo del teléfono. El botón del medio lo pone el mapa; en las demás pantallas lleva a iniciar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { LayoutGrid, LogOut, MessageCircle, Navigation, Play, type LucideIcon } from 'lucide-react';
import { closeChat, openChat, useChats, useChatView } from '../lib/chat.ts';
import { int } from '../lib/format.ts';
import { ROLE } from '../lib/labels.ts';
import { useDashboard } from '../lib/queries.ts';
import { useMe } from '../lib/session.tsx';
import { useTracker } from '../lib/tracker.ts';
import { Dialog } from '../ui/dialog.tsx';
import { buttonClass, cx } from '../ui/kit.tsx';
import { EASE, gsap, reduced, useGSAP } from '../ui/motion.tsx';
import { LinkDot } from '../ui/LinkDot.tsx';
import { ACTION, tap } from '../ui/phone.ts';
import { MENU, signOut, type Section } from './menu.ts';

const Badge = ({ n, tone = 'bg-red-600' }: { n: number; tone?: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(() => { if (ref.current && !reduced()) gsap.fromTo(ref.current, { scale: 0.3 }, { scale: 1, duration: 0.6, ease: 'back.out(2.6)' }); }, { dependencies: [n] });
  return <span ref={ref} className={cx('absolute -right-1 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold tabular-nums text-white ring-2 ring-white', tone)}>{n > 99 ? '99+' : int(n)}</span>;
};
const face = (on: boolean) => cx('pestana relative flex h-full min-w-0 touch-manipulation select-none flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold -outline-offset-4 transition-colors duration-200', on ? 'text-brand-700' : 'text-ink-500');
function Inside({ icon: Icon, label, n = 0, on, dot }: { /** Lleva el puntito del servidor. */ dot?: boolean; icon: LucideIcon; label: string; n?: number; on: boolean }) {
  return <><span className="pestana-cara relative grid h-8 w-14 place-items-center"><span className={cx('relative', on && 'pestana-salta')}><Icon size={22} strokeWidth={on ? 2.3 : 1.9} aria-hidden />{n > 0 && <span className="absolute -right-1.5 -top-0.5"><Badge n={n} /></span>}{dot && !n && <LinkDot className="!absolute -right-2 -top-0.5" />}</span></span><span className="max-w-full truncate leading-[14px]">{label}{n > 0 && <span className="sr-only">: {n} sin ver</span>}</span></>;
}

function More({ items, alerts, onClose }: { items: Section[]; alerts: number; onClose: () => void }) {
  const me = useMe(), { pathname } = useLocation();
  return (
    <Dialog title={me.fullName} icon={<LayoutGrid size={19} />} onClose={onClose}>
      <div className="min-h-0 overflow-y-auto px-5 pb-[max(20px,env(safe-area-inset-bottom))]">
        <p className="-mt-1 mb-4 pl-[52px] text-meta text-ink-500">{ROLE[me.role]}</p>
        <nav aria-label="Más secciones" className="grid grid-cols-2 gap-2.5">{items.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} data-field onClick={() => { tap(); onClose(); }} aria-current={pathname.startsWith(to) ? 'page' : undefined} className="flex h-[76px] items-center gap-3 rounded-2xl bg-tint px-3.5 text-sm font-semibold text-ink-900 ring-1 ring-inset ring-ink-100 transition-transform duration-150 active:scale-[.96] aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700">
            <span aria-hidden className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-brand-700 shadow-e1"><Icon size={20} />{to === '/alertas' && alerts > 0 && <Badge n={alerts} />}</span>{label}
          </Link>))}</nav>
        <button type="button" data-field onClick={signOut} className={cx(buttonClass(), 'mt-4 w-full !min-h-12 !text-sm')}><LogOut size={17} aria-hidden />Salir</button>
      </div>
    </Dialog>
  );
}

export function TabBar({ onMap }: { onMap: boolean }) {
  const me = useMe(), { pathname } = useLocation(), chat = useChatView().open, unread = useChats().data?.reduce((s, c) => s + c.unread, 0) ?? 0, alerts = useDashboard(me.can('alerts.view')).data?.openAlerts ?? 0, trip = useTracker().trip;
  const [more, setMore] = useState(false), box = useRef<HTMLElement>(null), mark = useRef<HTMLElement>(null), placed = useRef(false);
  const all = MENU.filter((m) => me.can(m.need)), talks = me.can('chat.use'), own = me.can('own.edit'), slots = 4 - (talks ? 1 : 0);
  // El proveedor tiene su cuenta en Ajustes. Para la oficina, "Más" reúne el resto y la salida.
  const main = own ? all.slice(0, slots) : all.slice(0, slots - 1), rest = own ? [] : all.slice(main.length), section = `/${pathname.split('/')[1] ?? ''}`, inRest = rest.some((m) => m.to === section);
  const tabs = [
    ...main.map((m) => { const on = !chat && !more && section === m.to; return <Link key={m.to} to={m.to} data-on={on || undefined} aria-current={section === m.to ? 'page' : undefined} onClick={() => { tap(); closeChat(); }} className={face(on)}><Inside icon={m.icon} label={m.short ?? m.label} on={on} n={m.to === '/alertas' ? alerts : 0} dot={own && m === all.at(-1)} /></Link>; }),
    ...(talks ? [<button key="chat" type="button" data-chat data-on={chat || undefined} aria-expanded={chat} onClick={() => { tap(); openChat(); }} className={face(chat)}><Inside icon={MessageCircle} label="Mensajes" on={chat} n={unread} /></button>] : []),
    ...(own ? [] : [<button key="mas" type="button" data-on={more || (inRest && !chat) || undefined} aria-expanded={more} onClick={() => { tap(); setMore(true); }} className={face(more || (inRest && !chat))}><Inside icon={LayoutGrid} label="Más" on={more || (inRest && !chat)} n={rest.some((m) => m.to === '/alertas') ? alerts : 0} dot /></button>]),
  ];
  // El último elemento del proveedor es Ajustes: Mensajes va antes, en el mismo lugar que en la oficina.
  if (own && talks) tabs.splice(-2, 2, tabs.at(-1)!, tabs.at(-2)!);
  const half = Math.ceil(tabs.length / 2), acts = me.can('trips.start'), at = chat ? 'chat' : more ? 'mas' : section;
  const move = (glide: boolean) => {
    const on = box.current?.querySelector<HTMLElement>('[data-on]'), el = mark.current;
    if (!el) return;
    if (!on) { el.style.visibility = 'hidden'; placed.current = false; return; }
    const x = on.offsetLeft + on.offsetWidth / 2 - 28, from = el.getBoundingClientRect(), middle = from.left + from.width / 2;
    for (const a of el.getAnimations()) a.cancel();
    el.style.visibility = 'visible'; el.style.translate = `${x}px 0`;
    // Se estira al salir y se acomoda al llegar.
    if (glide && placed.current && !reduced()) {
      const to = el.getBoundingClientRect();
      el.animate([{ translate: `${x + middle - to.left - to.width / 2}px 0` }, { translate: `${x}px 0` }], { duration: 460, easing: EASE.spring });
      el.animate([{ scale: '1 1' }, { scale: '1.4 .78', offset: 0.28 }, { scale: '.96 1.05', offset: 0.72 }, { scale: '1 1' }], { duration: 520, easing: 'ease-out' });
    }
    placed.current = true;
  };
  useLayoutEffect(() => move(true), [at]);
  // Al girar el teléfono cambian los anchos.
  const place = useRef(move); useEffect(() => { place.current = move; });
  useEffect(() => { let w = box.current?.offsetWidth ?? 0; const ro = new ResizeObserver(() => { const n = box.current?.offsetWidth ?? 0; if (n !== w) { w = n; place.current(false); } }); if (box.current) ro.observe(box.current); return () => ro.disconnect(); }, []);
  return (
    <>
      <nav ref={box} aria-label="Secciones" className="barra glass absolute inset-x-0 bottom-0 z-30 grid" style={{ gridTemplateColumns: acts ? `repeat(${half},1fr) 84px repeat(${tabs.length - half},1fr)` : `repeat(${tabs.length},1fr)` }}>
        <i ref={mark} aria-hidden className="pestana-marca invisible absolute left-0 h-8 w-14 rounded-full bg-brand-600/12" />
        {tabs.slice(0, half)}
        {acts && <div id={ACTION} className="relative">
          {!onMap && <Link to={trip ? '/' : '/?iniciar=1'} onClick={() => { tap(); closeChat(); }} className="accion" data-tone={trip ? 'red' : 'brand'}><span className="accion-cara">{trip ? <Navigation size={25} fill="currentColor" aria-hidden /> : <Play size={26} fill="currentColor" aria-hidden className="ml-0.5" />}</span><span className="accion-texto">{trip ? 'En viaje' : 'Iniciar'}</span></Link>}
        </div>}
        {tabs.slice(half)}
      </nav>
      {more && <More items={rest} alerts={alerts} onClose={() => setMore(false)} />}
    </>
  );
}
