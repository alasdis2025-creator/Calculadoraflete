import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Clock3, Hourglass, MapPin, MessageCircle, Phone, RotateCcw, Search, SendHorizontal, Siren, Trash2, TriangleAlert, Wrench, X, type LucideIcon } from 'lucide-react';
import { byDay, dayLabel } from '../lib/activity.ts';
import { closeChat, freshFix, openChat, outbox, useChats, useChatView, useOutbox, useThread, type Draft } from '../lib/chat.ts';
import { initials, time } from '../lib/format.ts';
import { REPORT_KIND } from '../lib/labels.ts';
import { api, useMe } from '../lib/session.tsx';
import { locate, useTracker, type Fix } from '../lib/tracker.ts';
import type { ChatRow, Message, MessageKind, ReportKind } from '../lib/types.ts';
import { cx, Empty, ErrorState, IconButton, Loading, useMedia, useNow } from '../ui/kit.tsx';
import { gsap, reduced, useAppear, useGSAP } from '../ui/motion.tsx';

export const REPORT_ICON: Record<ReportKind, LucideIcon> = { ACCIDENTE: Siren, AVERIA: Wrench, DEMORA: Hourglass, OTRO: TriangleAlert };
const KINDS = Object.keys(REPORT_KIND) as ReportKind[];
const label = (kind: MessageKind, body: string | null) => (kind === 'TEXTO' ? body ?? '' : [REPORT_KIND[kind], body].filter(Boolean).join(': '));
const Avatar = ({ name }: { name: string }) => <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-50 text-meta font-semibold text-brand-700">{initials(name)}</span>;
const Count = ({ n, className }: { n: number; className?: string }) => <span className={cx('grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1.5 text-caption font-bold tabular-nums text-white', className)}>{n > 99 ? '99+' : n}<span className="sr-only"> sin leer</span></span>;

/** Botón del encabezado, con lo que falta leer. */
export function ChatButton() {
  const me = useMe(), chats = useChats().data, view = useChatView(), n = chats?.reduce((s, c) => s + c.unread, 0) ?? 0, dot = useRef<HTMLSpanElement>(null);
  useGSAP(() => { if (n && dot.current && !reduced()) gsap.fromTo(dot.current, { scale: 0.4 }, { scale: 1, duration: 0.6, ease: 'back.out(2.6)' }); }, { dependencies: [n] });
  if (!me.can('chat.use')) return null;
  return <button type="button" data-chat aria-label={n ? `Mensajes: ${n} sin leer` : 'Mensajes'} title="Mensajes" aria-expanded={view.open} onClick={() => (view.open ? closeChat() : openChat())} className="panel relative grid h-10 w-10 place-items-center rounded-full text-brand-700 hover:bg-brand-50 max-[480px]:h-9 max-[480px]:w-9"><MessageCircle size={18} aria-hidden />{n > 0 && <span ref={dot} aria-hidden className="absolute -right-1 -top-1"><Count n={n} className="ring-2 ring-white" /></span>}</button>;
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
  useGSAP(() => { if (box.current && !reduced()) gsap.from(box.current, { x: 48, opacity: 0, duration: 0.5, ease: 'expo.out', clearProps: 'opacity,transform' }); }, []);
  const close = () => {
    if (leaving.current) return;
    leaving.current = true;
    const end = () => { closeChat(); document.querySelector<HTMLElement>('[data-chat]')?.focus(); };
    if (reduced() || !box.current) end(); else gsap.to(box.current, { x: 40, opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: end });
  };
  return (
    <section ref={box} role="dialog" aria-label="Mensajes" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
      className="panel fixed bottom-5 right-4 top-[84px] z-40 flex w-[392px] flex-col overflow-hidden angosto:inset-0 angosto:w-auto angosto:!rounded-none">
      <header className="flex h-16 shrink-0 items-center gap-2.5 bg-linear-to-r from-brand-700 to-brand-500 pl-4 pr-2 text-white">
        {id && !provider && <IconButton label="Volver a las conversaciones" onClick={() => openChat()} className="-ml-2 !text-white hover:!bg-white/15"><ChevronLeft size={20} aria-hidden /></IconButton>}
        <div className="min-w-0 flex-1"><h2 className="truncate text-[19px] font-light leading-tight">{provider ? 'Administración' : id ? chat?.providerName ?? 'Conversación' : 'Mensajes'}</h2>{id && !provider && !!chat?.onTrip && <p className="text-meta text-white/80">{chat.onTrip} en viaje</p>}</div>
        <IconButton label="Cerrar mensajes" onClick={close} className="!text-white hover:!bg-white/15"><X size={19} aria-hidden /></IconButton>
      </header>
      {id ? <ThreadView key={id} providerId={id} unread={chat?.unread ?? 0} /> : chats.data ? <List rows={chats.data} /> : chats.error ? <ErrorState error={chats.error} retry={chats.refetch} /> : <Loading flush />}
    </section>
  );
}

function List({ rows }: { rows: ChatRow[] }) {
  const [find, setFind] = useState(''), now = useNow(30_000), box = useRef<HTMLUListElement>(null), word = find.trim().toLowerCase(), shown = rows.filter((r) => r.providerName.toLowerCase().includes(word));
  useAppear(box, { from: { x: 18 } });
  return <>
    {rows.length > 6 && <label className="mx-3 mt-3 flex h-10 shrink-0 items-center gap-2.5 rounded-xl bg-tint px-3 text-ink-500"><Search size={16} aria-hidden /><input type="search" aria-label="Buscar proveedor" placeholder="Buscar" value={find} onChange={(e) => setFind(e.target.value)} className="min-w-0 flex-1 bg-transparent text-body text-ink-900 outline-none angosto:text-base" /></label>}
    <ul ref={box} className="min-h-0 flex-1 overflow-y-auto p-2">
      {shown.map((c) => (
        <li key={c.providerId}><button type="button" onClick={() => openChat(c.providerId)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-tint">
          <Avatar name={c.providerName} />
          <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-body font-semibold text-ink-900">{c.providerName}</b>{c.lastAt && <time dateTime={c.lastAt} className="shrink-0 text-caption tabular-nums text-ink-500">{dayLabel(c.lastAt, now) === 'Hoy' ? time(c.lastAt) : dayLabel(c.lastAt, now)}</time>}</span>
            <span className="flex items-center justify-between gap-2"><span className={cx('truncate text-meta', c.unreadReports ? 'font-semibold text-red-700' : c.unread ? 'font-semibold text-ink-800' : 'text-ink-500')}>{c.lastKind ? `${c.lastFromOffice ? 'Oficina: ' : ''}${label(c.lastKind, c.lastBody)}` : 'Sin mensajes'}</span>{c.unread > 0 && <Count n={c.unread} />}</span></span>
        </button></li>
      ))}
      {!shown.length && <Empty title={rows.length ? 'Ninguno coincide' : 'Sin proveedores'} />}
    </ul>
  </>;
}

type Bubble = Pick<Message, 'id' | 'kind' | 'body' | 'lat' | 'lon' | 'sentAt'> & { mine: boolean; who: string; plate: string | null; resolved: boolean; seq: number | null; draft?: Draft };
function ThreadView({ providerId, unread }: { providerId: string; unread: number }) {
  const me = useMe(), qc = useQueryClient(), q = useThread(providerId), queue = useOutbox(), now = useNow(30_000), office = me.role !== 'PROVEEDOR', box = useRef<HTMLDivElement>(null);
  const messages = useMemo(() => [...new Map((q.data?.pages ?? []).toReversed().flatMap((p) => p.items).map((m) => [m.id, m])).values()], [q.data]);
  const last = messages.at(-1)?.seq ?? 0, seen = q.data?.pages[0]?.seenSeq ?? 0;
  const list = useMemo<Bubble[]>(() => {
    const have = new Set(messages.map((m) => m.id));
    return [...messages.map((m) => ({ ...m, mine: m.fromOffice === office, who: m.senderName })), ...queue.filter((d) => d.providerId === providerId && !have.has(d.id)).map((d) => ({ ...d, mine: true, who: '', plate: null, resolved: false, seq: null, draft: d }))];
  }, [messages, queue, providerId, office]);
  // Leído es lo que se mostró con la ventana a la vista.
  const visible = useVisible(), marked = useRef(0);
  useEffect(() => {
    if (!visible || !last || (marked.current >= last && !unread)) return;
    marked.current = last;
    void api.post(`/chats/${providerId}/read`, { seq: last }).then(() => qc.invalidateQueries({ queryKey: ['chats'] })).catch(() => { marked.current = 0; });
  }, [visible, last, unread, providerId, qc]);
  useAppear(box, { select: '[data-m]', from: { y: 16, scale: 0.97 }, each: 0.02 });
  const lastMine = list.findLast((m) => m.mine && !m.draft);
  return <>
    {/* Invertido: arranca abajo, y lo viejo que se carga arriba no mueve lo que se está leyendo. */}
    <div tabIndex={0} role="log" aria-label="Conversación" className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain px-3.5 py-3"
      onScroll={(e) => { const s = e.currentTarget; if (q.hasNextPage && !q.isFetchingNextPage && s.scrollHeight - s.clientHeight + s.scrollTop < 160) void q.fetchNextPage(); }}>
      {!q.data ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} flush />) : !list.length ? <div className="my-auto"><Empty icon={<MessageCircle size={20} />} title="Sin mensajes" /></div> : (
        <div ref={box} className="mb-auto">
          {q.hasNextPage && <button type="button" onClick={() => { void q.fetchNextPage(); }} className="mx-auto mb-2 block rounded-full px-3 py-1 text-meta font-semibold text-brand-700 hover:bg-tint">Anteriores</button>}
          {byDay(list, (m) => m.sentAt, now).map((g) => (
            <section key={g.rows[0]!.id}><h3 className="sticky top-0 z-10 mx-auto my-2 w-fit rounded-full bg-white px-2.5 py-0.5 text-caption font-semibold text-ink-600 shadow-e1">{g.day}</h3>
              <ol className="space-y-1">{g.rows.map((m, i) => <Item key={m.id} m={m} first={i === 0 || g.rows[i - 1]!.mine !== m.mine || g.rows[i - 1]!.who !== m.who} office={office} seen={m === lastMine && m.seq !== null && m.seq <= seen} />)}</ol></section>
          ))}
        </div>
      )}
    </div>
    <Composer providerId={providerId} reports={!office} />
  </>;
}
function useVisible() {
  const [on, set] = useState(!document.hidden);
  useEffect(() => { const f = () => set(!document.hidden); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  return on;
}

function Item({ m, first, office, seen }: { m: Bubble; first: boolean; office: boolean; seen: boolean }) {
  const report = m.kind === 'TEXTO' ? null : m.kind, Icon = report && REPORT_ICON[report], red = report === 'ACCIDENTE', tone = m.mine ? 'text-white/75' : 'text-ink-500';
  return (
    <li className={cx('flex flex-col', m.mine ? 'items-end' : 'items-start', first && 'pt-2')}>
      {first && !m.draft && (m.who || m.plate) && <p className="mb-0.5 px-1 text-caption font-medium text-ink-500">{[m.who, m.plate].filter(Boolean).join(' · ')}</p>}
      <div data-m className={cx('max-w-[84%] rounded-2xl px-3 py-2', m.mine ? 'rounded-br-md' : 'rounded-bl-md', red ? 'bg-red-600 text-white' : m.mine ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-900', m.draft && 'opacity-75')}>
        {report && Icon && <p className="flex items-center gap-2 text-sm font-semibold"><Icon size={17} aria-hidden />{REPORT_KIND[report]}{m.resolved && <span className="rounded-full bg-emerald-600 px-2 text-caption font-bold text-white">Resuelto</span>}</p>}
        {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
        <p className={cx('flex items-center justify-end gap-2 text-caption tabular-nums', red ? 'text-white/85' : tone)}>
          {m.lat !== null && m.lon !== null && (office ? <Link to={`/?${new URLSearchParams({ punto: `${m.lat},${m.lon},${[label(m.kind, null) || 'Ubicación', m.plate].filter(Boolean).join(' ')}` })}`} onClick={() => { if (matchMedia('(max-width: 1099px)').matches) closeChat(); }} className="mr-auto flex items-center gap-1 font-semibold underline underline-offset-2"><MapPin size={12} aria-hidden />Ver en el mapa</Link> : <MapPin size={12} role="img" aria-label="Con ubicación" className="mr-auto" />)}
          {m.draft && !m.draft.error && <Clock3 size={11} role="img" aria-label="Enviando" />}<time dateTime={m.sentAt}>{time(m.sentAt)}</time>
        </p>
      </div>
      {m.draft?.error && <p role="alert" className="mt-0.5 flex items-center gap-1 text-meta text-red-700">{m.draft.error}<IconButton label="Reintentar" onClick={() => outbox.retry(m.id)} className="!h-7 !w-7"><RotateCcw size={14} aria-hidden /></IconButton><IconButton label="Descartar" onClick={() => outbox.drop(m.id)} className="!h-7 !w-7"><Trash2 size={14} aria-hidden /></IconButton></p>}
      {seen && <p className="mt-0.5 px-1 text-caption text-ink-500">Visto</p>}
    </li>
  );
}

function Composer({ providerId, reports }: { providerId: string; reports: boolean }) {
  const [text, setText] = useState(''), [kind, setKind] = useState<ReportKind | null>(null), [busy, setBusy] = useState(false), input = useRef<HTMLTextAreaElement>(null), wide = useMedia('(min-width: 1100px)');
  const { trip, fix } = useTracker(), spot = useRef<Promise<Fix | null> | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; if (wide) input.current?.focus(); return () => { alive.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k: ReportKind) => {
    const next = k === kind ? null : k;
    setKind(next); input.current?.focus();
    // La posición se busca mientras escribe. Sin permiso o sin señal, el aviso sale igual.
    if (next) spot.current ??= locate().catch(() => null);
  };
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
    spot.current = null; setBusy(false); setText(''); setKind(null); input.current?.focus();
  };
  return (
    <form onSubmit={(e) => { void submit(e); }} className="shrink-0 border-t border-ink-100 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      {reports && <div role="group" aria-label="Avisar" className="mb-2.5 grid grid-cols-4 gap-1.5">{KINDS.map((k) => { const Icon = REPORT_ICON[k], on = kind === k, red = k === 'ACCIDENTE'; return (
        <button key={k} type="button" aria-pressed={on} onClick={() => pick(k)} className={cx('flex h-14 flex-col items-center justify-center gap-1 rounded-xl text-caption font-semibold transition active:scale-95', on ? (red ? 'bg-red-600 text-white' : 'bg-brand-600 text-white') : red ? 'bg-red-50 text-red-700' : 'bg-tint text-ink-700 hover:text-brand-700')}><Icon size={18} aria-hidden />{k === 'OTRO' ? 'Otro' : REPORT_KIND[k]}</button>); })}</div>}
      {kind === 'ACCIDENTE' && <a href="tel:911" className="mb-2.5 flex h-11 items-center justify-center gap-2 rounded-xl text-body font-semibold text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50"><Phone size={16} aria-hidden />Llamar al 911</a>}
      <div className="flex items-end gap-2">
        <textarea ref={input} rows={1} maxLength={2000} aria-label="Mensaje" placeholder={kind === 'OTRO' ? '¿Qué pasó?' : kind ? '¿Qué pasó? (opcional)' : 'Mensaje'} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && wide) { e.preventDefault(); void submit(); } }} className="control max-h-28 !min-h-11 flex-1 resize-none !py-3 [field-sizing:content] angosto:!text-base angosto:!py-2.5" />
        <button type="submit" disabled={!ready} aria-label={kind ? `Enviar aviso: ${REPORT_KIND[kind]}` : 'Enviar'} aria-busy={busy || undefined} className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white transition active:scale-95 disabled:opacity-40', kind === 'ACCIDENTE' ? 'bg-red-600' : 'bg-brand-600')}><SendHorizontal size={18} aria-hidden className={cx(busy && 'animate-pulse')} /></button>
      </div>
      {kind && <p className="mt-1.5 flex items-center gap-1 text-caption text-ink-500"><MapPin size={11} aria-hidden />Se envía con tu ubicación</p>}
    </form>
  );
}
