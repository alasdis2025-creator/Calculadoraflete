import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Bot, Check, CheckCheck, ChevronLeft, CircleCheck, CirclePause, Clock3, Flag, Hourglass, MapPin, MessageCircle, Phone, Play, RotateCcw, Search, SendHorizontal, Siren, Trash2, TriangleAlert, Wrench, X, type LucideIcon } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { byDay, dayLabel } from '../lib/activity.ts';
import { closeChat, freshFix, openChat, outbox, quickReplies, tellAuto, useChats, useChatView, useOutbox, useThread, weave, type Draft } from '../lib/chat.ts';
import { time } from '../lib/format.ts';
import { REPORT_KIND } from '../lib/labels.ts';
import { api, useMe } from '../lib/session.tsx';
import { locate, useTracker, type Fix } from '../lib/tracker.ts';
import type { AutoMessage, ChatRow, Message, MessageKind, ReportKind } from '../lib/types.ts';
import { cx, Empty, ErrorState, IconButton, Loading, useMedia, useNow } from '../ui/kit.tsx';
import { gsap, reduced, useAppear, useGSAP } from '../ui/motion.tsx';
import { ChatAvatar } from './ChatAvatar.tsx';

export const REPORT_ICON: Record<ReportKind, LucideIcon> = { ACCIDENTE: Siren, AVERIA: Wrench, DEMORA: Hourglass, OTRO: TriangleAlert };
const KINDS = Object.keys(REPORT_KIND) as ReportKind[];
const label = (kind: MessageKind, body: string | null) => (kind === 'TEXTO' ? body ?? '' : [REPORT_KIND[kind], body].filter(Boolean).join(': '));
const Count = ({ n, className }: { n: number; className?: string }) => <span className={cx('grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1.5 text-caption font-bold tabular-nums text-white', className)}>{n > 99 ? '99+' : n}<span className="sr-only"> sin leer</span></span>;

/** Botón del encabezado, con lo que falta leer. */
export function ChatButton() {
  const me = useMe(), chats = useChats().data, view = useChatView(), n = chats?.reduce((s, c) => s + c.unread, 0) ?? 0, dot = useRef<HTMLSpanElement>(null);
  useGSAP(() => { if (n && dot.current && !reduced()) gsap.fromTo(dot.current, { scale: 0.4 }, { scale: 1, duration: 0.6, ease: 'back.out(2.6)' }); }, { dependencies: [n] });
  if (!me.can('chat.use')) return null;
  return <button type="button" data-chat aria-label={n ? `Mensajes: ${n} sin leer` : 'Mensajes'} title="Mensajes" aria-expanded={view.open} onClick={() => (view.open ? closeChat() : openChat())} className="panel glass vidrio relative grid h-12 w-12 place-items-center rounded-full angosto:h-10 angosto:w-10 text-brand-700 hover:bg-brand-50 max-[480px]:h-9 max-[480px]:w-9"><MessageCircle size={20} aria-hidden />{n > 0 && <span ref={dot} aria-hidden className="absolute -right-1 -top-1"><Count n={n} className="ring-2 ring-white" /></span>}</button>;
}

/** Mensajes al costado de la pantalla, o llenándola en el teléfono. */
export function Chat() {
  const view = useChatView(), me = useMe();
  useEffect(() => closeChat, []);
  return view.open && me.can('chat.use') ? <Drawer wanted={view.providerId} /> : null;
}
function Drawer({ wanted }: { wanted: string | null }) {
  const me = useMe(), chats = useChats(), box = useRef<HTMLElement>(null), leaving = useRef(false), provider = me.role === 'PROVEEDOR';
  const id = provider ? chats.data?.[0]?.providerId ?? null : wanted, chat = chats.data?.find((c) => c.providerId === id);
  useGSAP(() => { if (box.current && !reduced()) gsap.from(box.current, { ...(innerWidth < 768 ? { y: 70 } : { x: 40, y: -10, scale: 0.94 }), opacity: 0, transformOrigin: '100% 0', duration: 0.55, ease: 'expo.out', clearProps: 'opacity,transform,transformOrigin' }); }, []);
  const close = () => {
    if (leaving.current) return;
    leaving.current = true;
    const end = () => { closeChat(); document.querySelector<HTMLElement>('[data-chat]')?.focus(); };
    if (reduced() || !box.current) end(); else gsap.to(box.current, { ...(innerWidth < 768 ? { y: 60 } : { x: 32, scale: 0.96 }), opacity: 0, transformOrigin: '100% 0', duration: 0.2, ease: 'power2.in', onComplete: end });
  };
  return (
    <section ref={box} role="dialog" aria-label="Mensajes" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
      className="panel fixed bottom-5 right-4 top-[84px] z-40 flex w-[392px] flex-col overflow-hidden angosto:inset-0 angosto:w-auto angosto:!rounded-none">
      <header className="flex min-h-[68px] shrink-0 items-center gap-3 bg-linear-to-r from-brand-700 to-brand-500 pl-4 pr-2 text-white max-md:pt-[env(safe-area-inset-top)]">
        {id && !provider && <IconButton label="Volver a las conversaciones" onClick={() => openChat()} className="-ml-2 -mr-1 !text-white hover:!bg-white/15"><ChevronLeft size={20} aria-hidden /></IconButton>}
        <Head key={id ?? 'lista'}>
          {id && <ChatAvatar office={provider} live={!provider && !!chat?.onTrip} onDark />}
          <div className="min-w-0"><h2 className={cx('truncate leading-tight', id ? 'text-[15px] font-semibold' : 'text-[19px] font-light')}>{provider ? 'Administración' : id ? chat?.providerName ?? 'Conversación' : 'Mensajes'}</h2>{id && !provider && chat && <p className="text-meta text-white/80">{chat.onTrip ? `${chat.onTrip} en viaje` : 'Sin viaje'}</p>}</div>
        </Head>
        <IconButton label="Cerrar mensajes" onClick={close} className="!text-white hover:!bg-white/15"><X size={19} aria-hidden /></IconButton>
      </header>
      {id ? <ThreadView key={id} providerId={id} unread={chat?.unread ?? 0} onTrip={!!chat?.onTrip} /> : chats.data ? <List rows={chats.data} /> : chats.error ? <ErrorState error={chats.error} retry={chats.refetch} /> : <Loading flush />}
    </section>
  );
}

/** Al cambiar de conversación, el encabezado entra con ella. */
function Head({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(() => { if (ref.current && !reduced()) gsap.from(ref.current.children, { x: 18, opacity: 0, duration: 0.45, stagger: 0.05, ease: 'expo.out', clearProps: 'opacity,transform' }); }, []);
  return <div ref={ref} className="flex min-w-0 flex-1 items-center gap-3">{children}</div>;
}

function List({ rows }: { rows: ChatRow[] }) {
  const [find, setFind] = useState(''), now = useNow(30_000), box = useRef<HTMLUListElement>(null), word = find.trim().toLowerCase(), shown = rows.filter((r) => r.providerName.toLowerCase().includes(word));
  useAppear(box, { from: { x: 18 } });
  return <>
    {rows.length > 6 && <label className="mx-3 mt-3 flex h-10 shrink-0 items-center gap-2.5 rounded-xl bg-tint px-3 text-ink-500"><Search size={16} aria-hidden /><input type="search" aria-label="Buscar proveedor" placeholder="Buscar" value={find} onChange={(e) => setFind(e.target.value)} className="min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none angosto:text-base" /></label>}
    <ul ref={box} className="min-h-0 flex-1 overflow-y-auto p-2">
      {shown.map((c) => (
        <li key={c.providerId}><button type="button" onClick={() => openChat(c.providerId)} className="group flex w-full items-center gap-3 rounded-2xl px-2.5 py-3 text-left transition-colors hover:bg-tint">
          <ChatAvatar live={c.onTrip > 0} />
          <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-body font-semibold text-ink-900">{c.providerName}</b>{c.lastAt && <time dateTime={c.lastAt} className="shrink-0 text-caption tabular-nums text-ink-500">{dayLabel(c.lastAt, now) === 'Hoy' ? time(c.lastAt) : dayLabel(c.lastAt, now)}</time>}</span>
            <span className="flex items-center justify-between gap-2"><span className={cx('truncate text-meta', c.unreadReports ? 'font-semibold text-red-700' : c.unread ? 'font-semibold text-ink-800' : 'text-ink-500')}>{c.lastKind ? `${c.lastFromOffice ? 'Oficina: ' : ''}${label(c.lastKind, c.lastBody)}` : c.onTrip ? `${c.onTrip} en viaje` : 'Sin mensajes'}</span>{c.unread > 0 && <Count n={c.unread} />}</span></span>
        </button></li>
      ))}
      {!shown.length && <Empty title={rows.length ? 'Ninguno coincide' : 'Sin proveedores'} />}
    </ul>
  </>;
}

type Bubble = Pick<Message, 'id' | 'kind' | 'body' | 'lat' | 'lon' | 'sentAt'> & { mine: boolean; who: string; plate: string | null; truckName?: string | null | undefined; resolved: boolean; seq: number | null; draft?: Draft };
function ThreadView({ providerId, unread, onTrip }: { providerId: string; unread: number; onTrip: boolean }) {
  const me = useMe(), qc = useQueryClient(), q = useThread(providerId), queue = useOutbox(), now = useNow(30_000), office = me.role !== 'PROVEEDOR', box = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), [away, setAway] = useState(false);
  const messages = useMemo(() => [...new Map((q.data?.pages ?? []).toReversed().flatMap((p) => p.items).map((m) => [m.id, m])).values()], [q.data]);
  const last = messages.at(-1)?.seq ?? 0, seen = q.data?.pages[0]?.seenSeq ?? 0;
  const list = useMemo<Bubble[]>(() => {
    const have = new Set(messages.map((m) => m.id));
    return [...messages.map((m) => ({ ...m, mine: m.fromOffice === office, who: m.senderName })), ...queue.filter((d) => d.providerId === providerId && !have.has(d.id)).map((d) => ({ ...d, mine: true, who: '', plate: null, resolved: false, seq: null, draft: d }))];
  }, [messages, queue, providerId, office]);
  const days = useMemo(() => byDay(weave(list, [...new Map((q.data?.pages ?? []).flatMap((p) => p.auto).map((a) => [a.id, a])).values()]), (x) => x.at, now), [list, q.data, now]);
  // Leído es lo que se mostró con la ventana a la vista.
  const visible = useVisible(), marked = useRef(0);
  useEffect(() => {
    if (!visible || !last || (marked.current >= last && !unread)) return;
    marked.current = last;
    void api.post(`/chats/${providerId}/read`, { seq: last }).then(() => qc.invalidateQueries({ queryKey: ['chats'] })).catch(() => { marked.current = 0; });
  }, [visible, last, unread, providerId, qc]);
  // Cada globo sale de su lado; lo automático, del centro.
  useAppear(box, { select: '[data-m="yo"]', from: { x: 28, y: 14, scale: 0.86 }, each: 0.03 });
  useAppear(box, { select: '[data-m="otro"]', from: { x: -28, y: 14, scale: 0.86 }, each: 0.03 });
  useAppear(box, { select: '[data-m="solo"]', from: { y: 10, scale: 0.9 }, each: 0.03 });
  const bottom = () => scroller.current?.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
  return <>
    <div className="relative flex min-h-0 flex-1 flex-col bg-tint">
      {/* Invertido: arranca abajo, y lo viejo que se carga arriba no mueve lo que se está leyendo. */}
      <div ref={scroller} tabIndex={0} role="log" aria-label="Conversación" className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3"
        onScroll={(e) => { const s = e.currentTarget; setAway(s.scrollTop < -240); if (q.hasNextPage && !q.isFetchingNextPage && s.scrollHeight - s.clientHeight + s.scrollTop < 160) void q.fetchNextPage(); }}>
        {!q.data ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} flush />) : !days.length ? <div className="my-auto"><Empty icon={<MessageCircle size={20} />} title="Sin mensajes" /></div> : (
          <div ref={box} className="mb-auto">
            {q.hasNextPage && <button type="button" onClick={() => { void q.fetchNextPage(); }} className="mx-auto mb-2 block rounded-full px-3 py-1 text-meta font-semibold text-brand-700 hover:bg-brand-50">Anteriores</button>}
            {days.map((g) => (
              <section key={g.rows[0]!.m?.id ?? g.rows[0]!.auto!.id}><h3 className="sticky top-0 z-10 mx-auto my-2 w-fit rounded-full bg-white px-2.5 py-0.5 text-caption font-semibold text-ink-600 shadow-e1">{g.day}</h3>
                <ol className="space-y-1">{blocks(g.rows).map((b) => b.m ? <Item key={b.m.id} m={b.m} first={b.first} office={office} seen={b.m.seq !== null && b.m.seq <= seen} /> : <Autos key={b.autos.at(-1)!.id} list={b.autos} office={office} />)}</ol></section>
            ))}
          </div>
        )}
      </div>
      <button type="button" aria-label="Ir a lo último" tabIndex={away ? 0 : -1} aria-hidden={!away} onClick={bottom} className={cx('panel absolute bottom-3 right-3.5 grid h-9 w-9 place-items-center !rounded-full text-brand-700 transition duration-300', !away && 'pointer-events-none translate-y-3 scale-75 opacity-0')}><ArrowDown size={17} aria-hidden /></button>
    </div>
    <Composer providerId={providerId} reports={!office} onSent={bottom} quick={q.data ? quickReplies({ office, onTrip, last: list.at(-1) }) : []} />
  </>;
}
type Block = { m: Bubble; first: boolean; autos?: undefined } | { m?: undefined; autos: AutoMessage[] };
/** Los automáticos seguidos van juntos. */
function blocks(rows: readonly { m?: Bubble | undefined; auto?: AutoMessage | undefined }[]): Block[] {
  const out: Block[] = [];
  for (const r of rows) {
    const prev = out.at(-1);
    if (r.m) out.push({ m: r.m, first: !prev?.m || prev.m.mine !== r.m.mine || prev.m.who !== r.m.who });
    else if (prev?.autos) prev.autos.push(r.auto!); else out.push({ autos: [r.auto!] });
  }
  return out;
}
const AUTO_ICON: Record<AutoMessage['kind'], LucideIcon> = { INICIO: Play, PARADA: CirclePause, LLEGADA: Flag, FIN: CircleCheck, RECIBIDO: Bot, RESUELTO: CircleCheck };
const SHOWN = 4;
function Autos({ list, office }: { list: AutoMessage[]; office: boolean }) {
  const [all, setAll] = useState(false), hidden = all ? 0 : Math.max(0, list.length - SHOWN);
  return <>
    {hidden > 0 && <li className="flex justify-center"><button type="button" onClick={() => setAll(true)} className="rounded-full px-3 py-1 text-caption font-semibold text-brand-700 hover:bg-brand-50">{hidden} más</button></li>}
    {list.slice(hidden).map((a) => { const t = tellAuto(a), Icon = AUTO_ICON[a.kind], done = a.kind === 'FIN' || a.kind === 'RESUELTO' || a.kind === 'LLEGADA'; return a.kind === 'RECIBIDO' ? (
      <li key={a.id} className={cx('flex items-end gap-2 pt-2', office && 'justify-end')}>
        {!office && <ChatAvatar office small />}
        <div data-m={office ? 'yo' : 'otro'} className={cx('max-w-[80%] rounded-2xl bg-white px-3 py-2 text-ink-900 shadow-e1 ring-1 ring-inset ring-brand-100', office ? 'origin-bottom-right rounded-br-md' : 'origin-bottom-left rounded-bl-md')}>
          <p className="text-sm">{t.text}</p><p className="flex items-center gap-1 text-caption tabular-nums text-ink-500"><Bot size={12} aria-hidden />Automático<time dateTime={a.at} className="ml-auto pl-2">{time(a.at)}</time></p>
        </div>
      </li>
    ) : (
      <li key={a.id} className="flex justify-center py-0.5"><p data-m="solo" className="flex max-w-full items-center gap-2 rounded-full bg-white py-1 pl-1 pr-3 text-meta text-ink-600 shadow-e1">
        <span aria-hidden className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full', done ? 'bg-emerald-50 text-emerald-800' : 'bg-brand-50 text-brand-700')}><Icon size={13} /></span>
        <span className="truncate"><b className="font-semibold text-ink-900">{t.text}</b>{t.detail && ` · ${t.detail}`}</span><time dateTime={a.at} className="shrink-0 text-caption tabular-nums text-ink-500">{time(a.at)}</time>
      </p></li>); })}
  </>;
}
function useVisible() {
  const [on, set] = useState(!document.hidden);
  useEffect(() => { const f = () => set(!document.hidden); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  return on;
}

function Item({ m, first, office, seen }: { m: Bubble; first: boolean; office: boolean; seen: boolean }) {
  const report = m.kind === 'TEXTO' ? null : m.kind, Icon = report && REPORT_ICON[report], red = report === 'ACCIDENTE', tone = m.mine ? 'text-white/75' : 'text-ink-500';
  const Tick = seen ? CheckCheck : Check;
  return (
    <li className={cx('flex items-end gap-2', m.mine && 'justify-end', first && 'pt-2')}>
      {!m.mine && (first ? <ChatAvatar office={!office} small className="mb-0.5 self-start mt-5" /> : <span className="w-7 shrink-0" />)}
      <div className={cx('flex min-w-0 max-w-[82%] flex-col', m.mine ? 'items-end' : 'items-start')}>
        {first && !m.draft && (m.who || m.plate) && <p className="mb-0.5 max-w-full truncate px-1 text-caption font-medium text-ink-500">{[m.who, nameOf(m)].filter(Boolean).join(' · ')}</p>}
        <div data-m={m.mine ? 'yo' : 'otro'} className={cx('max-w-full rounded-2xl px-3 py-2', m.mine ? 'origin-bottom-right rounded-br-md' : 'origin-bottom-left rounded-bl-md', red ? 'bg-red-600 text-white' : m.mine ? 'bg-linear-to-br from-brand-500 to-brand-600 text-white' : 'bg-white text-ink-900 shadow-e1', m.draft && 'opacity-75')}>
          {report && Icon && <p className="mb-1 flex items-center gap-2 text-sm font-semibold"><span aria-hidden className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-lg', red || m.mine ? 'bg-white/20' : 'bg-brand-50 text-brand-700')}><Icon size={16} /></span>{REPORT_KIND[report]}{m.resolved && <span className="rounded-full bg-emerald-600 px-2 text-caption font-bold text-white">Resuelto</span>}</p>}
          {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
          <p className={cx('flex items-center justify-end gap-1.5 text-caption tabular-nums', red ? 'text-white/85' : tone)}>
            {m.lat !== null && m.lon !== null && (office ? <Link to={`/?${new URLSearchParams({ punto: `${m.lat},${m.lon},${[label(m.kind, null) || 'Ubicación', nameOf(m)].filter(Boolean).join(' ')}` })}`} onClick={() => { if (matchMedia('(max-width: 1099px)').matches) closeChat(); }} className="mr-auto flex items-center gap-1 pr-2 font-semibold underline underline-offset-2"><MapPin size={12} aria-hidden />Ver en el mapa</Link> : <MapPin size={12} role="img" aria-label="Con ubicación" className="mr-auto" />)}
            <time dateTime={m.sentAt}>{time(m.sentAt)}</time>
            {m.draft ? !m.draft.error && <Clock3 size={12} role="img" aria-label="Enviando" /> : m.mine && <Tick key={String(seen)} size={14} role="img" aria-label={seen ? 'Visto' : 'Enviado'} className={cx(seen && !red && 'text-[#9BE1FF]')} />}
          </p>
        </div>
        {m.draft?.error && <p role="alert" className="mt-0.5 flex items-center gap-1 text-meta text-red-700">{m.draft.error}<IconButton label="Reintentar" onClick={() => outbox.retry(m.id)} className="!h-7 !w-7"><RotateCcw size={14} aria-hidden /></IconButton><IconButton label="Descartar" onClick={() => outbox.drop(m.id)} className="!h-7 !w-7"><Trash2 size={14} aria-hidden /></IconButton></p>}
      </div>
    </li>
  );
}

function Composer({ providerId, reports, quick, onSent }: { providerId: string; reports: boolean; quick: string[]; onSent: () => void }) {
  const [text, setText] = useState(''), [kind, setKind] = useState<ReportKind | null>(null), [busy, setBusy] = useState(false), input = useRef<HTMLTextAreaElement>(null), wide = useMedia('(min-width: 1100px)');
  const { trip, fix } = useTracker(), spot = useRef<Promise<Fix | null> | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; if (wide) input.current?.focus(); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k: ReportKind) => {
    const next = k === kind ? null : k;
    setKind(next); input.current?.focus();
    // La posición se busca mientras escribe. Sin permiso o sin señal, el aviso sale igual.
    if (next) spot.current ??= locate().then((r) => r.fix ?? r.rough ?? null, () => null);
  };
  const plane = useRef<HTMLSpanElement>(null), chips = useRef<HTMLDivElement>(null);
  useAppear(chips, { from: { y: 10, scale: 0.9 }, each: 0.05 });
  /** Sale el avioncito y vuelve por el otro lado. */
  const fly = () => { if (plane.current && !reduced()) gsap.timeline({ overwrite: true }).to(plane.current, { x: 26, opacity: 0, duration: 0.2, ease: 'power2.in' }).set(plane.current, { x: -22 }).to(plane.current, { x: 0, opacity: 1, duration: 0.4, ease: 'back.out(1.8)', clearProps: 'all' }); };
  const say = (words: string) => { outbox.add({ id: crypto.randomUUID(), providerId, kind: 'TEXTO', body: words, tripId: reports ? trip?.id ?? null : null, lat: null, lon: null, sentAt: new Date(api.now()).toISOString() }); fly(); onSent(); };
  const body = text.trim(), ready = !busy && (body !== '' || (kind !== null && kind !== 'OTRO'));
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    const sentAt = new Date(api.now()).toISOString();
    let at: Fix | null = null;
    if (kind) {
      setBusy(true);
      at = freshFix(fix, Date.now()) ?? await Promise.race([spot.current ?? Promise.resolve(null), new Promise<null>((r) => setTimeout(() => r(null), 4_000))]);
    }
    outbox.add({ id: crypto.randomUUID(), providerId, kind: kind ?? 'TEXTO', body, tripId: reports ? trip?.id ?? null : null, lat: at?.lat ?? null, lon: at?.lon ?? null, sentAt });
    if (!alive.current) return;
    fly(); onSent();
    spot.current = null; setBusy(false); setText(''); setKind(null); input.current?.focus();
  };
  return (
    <form onSubmit={(e) => { void submit(e); }} className="shrink-0 border-t border-ink-100 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      {reports && <div role="group" aria-label="Avisar" className="mb-2.5 grid grid-cols-4 gap-1.5">{KINDS.map((k) => { const Icon = REPORT_ICON[k], on = kind === k, red = k === 'ACCIDENTE'; return (
        <button key={k} type="button" aria-pressed={on} onClick={() => pick(k)} className={cx('flex h-14 flex-col items-center justify-center gap-1 rounded-xl text-caption font-semibold transition active:scale-95', on ? (red ? 'bg-red-600 text-white' : 'bg-brand-600 text-white') : red ? 'bg-red-50 text-red-700' : 'bg-tint text-ink-700 hover:text-brand-700')}><Icon size={18} aria-hidden />{k === 'OTRO' ? 'Otro' : REPORT_KIND[k]}</button>); })}</div>}
      {kind === 'ACCIDENTE' && <a href="tel:911" className="mb-2.5 flex h-11 items-center justify-center gap-2 rounded-xl text-body font-semibold text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50"><Phone size={16} aria-hidden />Llamar al 911</a>}
      {!body && !kind && quick.length > 0 && <div ref={chips} role="group" aria-label="Respuestas rápidas" className="mb-2.5 flex flex-wrap gap-1.5">{quick.map((w) => <button key={w} type="button" onClick={() => say(w)} className="h-8 rounded-full bg-brand-50 px-3 text-meta font-semibold text-brand-700 transition hover:bg-brand-100 active:scale-95">{w}</button>)}</div>}
      <div className="flex items-end gap-2">
        <textarea ref={input} rows={1} maxLength={2000} aria-label="Mensaje" placeholder={kind === 'OTRO' ? '¿Qué pasó?' : kind ? '¿Qué pasó? (opcional)' : 'Mensaje'} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && wide) { e.preventDefault(); void submit(); } }} className="control max-h-28 !min-h-11 flex-1 resize-none !py-3 [field-sizing:content] angosto:!text-base angosto:!py-2.5" />
        <button type="submit" disabled={!ready} aria-label={kind ? `Enviar aviso: ${REPORT_KIND[kind]}` : 'Enviar'} aria-busy={busy || undefined} className={cx('grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl text-white transition active:scale-95 disabled:opacity-40', kind === 'ACCIDENTE' ? 'bg-red-600' : 'bg-brand-600')}><span ref={plane} aria-hidden className={cx('block', busy && 'animate-pulse')}><SendHorizontal size={18} /></span></button>
      </div>
      {kind && <p className="mt-1.5 flex items-center gap-1 text-caption text-ink-500"><MapPin size={11} aria-hidden />Se envía con tu ubicación</p>}
    </form>
  );
}
