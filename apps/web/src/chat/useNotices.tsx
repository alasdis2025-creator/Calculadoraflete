import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, CircleCheck, CirclePause, FileText, Flag, MessageCircle, Play, SatelliteDish, type LucideIcon } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { mapLink, noticeKey, tell, worthTelling } from '../lib/activity.ts';
import { openChat, useChats, useChatView } from '../lib/chat.ts';
import { enablePush, usePush } from '../lib/push.ts';
import { api, useMe } from '../lib/session.tsx';
import type { ActivityKind, ActivityRow, Page, ReportKind } from '../lib/types.ts';
import { errorText } from '../lib/api.ts';
import { clearNotices, dismiss, notify, toast } from '../ui/toast.tsx';
import { REPORT_ICON } from './Chat.tsx';

/** Todos los tipos, así el compilador avisa si falta uno: un aviso sin ícono tumbaría la pantalla entera. */
export const ICON: Record<Exclude<ActivityKind, 'REPORTE'>, LucideIcon> = { INICIO: Play, PARADA: CirclePause, LLEGADA: Flag, FIN: CircleCheck, ALERTA: SatelliteDish, INFORME: FileText };
export const noticeIcon = (a: Pick<ActivityRow, 'kind' | 'sub'>): LucideIcon => (a.kind === 'REPORTE' ? REPORT_ICON[a.sub as ReportKind] : ICON[a.kind]) ?? BellRing;
const ASKED = 'alas-fleet-push-ofrecido', offered = { get: () => { try { return localStorage.getItem(ASKED) === '1'; } catch { return true; } }, set: () => { try { localStorage.setItem(ASKED, '1'); } catch { /* sin almacenamiento */ } } };
/** Avisa en el momento lo que va pasando. Lo que ya estaba al entrar no se avisa. */
export function useNotices() {
  const me = useMe(), go = useNavigate(), qc = useQueryClient(), view = useChatView(), chats = useChats().data;
  const recent = useQuery({ queryKey: ['activity-now'], enabled: me.can('alerts.view'), refetchInterval: 12_000, queryFn: ({ signal }) => api.get<Page<ActivityRow>>('/activity', { limit: 30 }, signal).then((r) => r.items) }).data;
  const known = useRef<Set<string> | null>(null), unread = useRef<Map<string, number> | null>(null), reports = useRef(0);
  useEffect(() => {
    if (!recent) return;
    const first = !known.current, had = known.current ??= new Set(), fresh = recent.filter((a) => !had.has(noticeKey(a)));
    for (const a of recent) had.add(noticeKey(a));
    if (first || !fresh.length) return;
    void qc.invalidateQueries({ queryKey: ['/activity'] });
    if (fresh.some((a) => a.kind === 'REPORTE' || a.kind === 'ALERTA')) { void qc.invalidateQueries({ queryKey: ['dashboard'] }); void qc.invalidateQueries({ queryKey: ['/alerts'] }); }
    if (fresh.some((a) => a.kind === 'INFORME')) { void qc.invalidateQueries({ queryKey: ['/reports/made'] }); void qc.invalidateQueries({ queryKey: ['/trips'] }); }
    const news = fresh.filter(worthTelling).toReversed().map((a) => ({ a, s: tell(a, api.now()) })), calm = news.filter((x) => !x.s.urgent);
    // Varias juntas entran en un solo aviso. Lo urgente va siempre aparte.
    if (calm.length > 2) notify({ id: 'novedades', icon: <BellRing size={18} />, title: `${calm.length} novedades`, text: [...new Set(calm.map((x) => nameOf(x.a) || x.a.providerName).filter(Boolean))].slice(0, 2).join(', '), go: () => { void go('/alertas'); } });
    for (const { a, s } of calm.length > 2 ? news.filter((x) => x.s.urgent) : news) {
      const Icon = noticeIcon(a), link = mapLink(a, s.title);
      notify({ id: noticeKey(a), icon: <Icon size={18} />, title: [nameOf(a) || a.providerName, s.title].filter(Boolean).join(' · '), text: s.detail || (a.driverName ?? a.providerName ?? ''), urgent: s.urgent, quiet: a.kind === 'PARADA' || a.kind === 'INFORME',
        go: () => { if (a.kind === 'REPORTE') openChat(a.providerId); if (link) void go(link); else if (a.kind !== 'REPORTE' && a.tripId) void go(`/viajes/${a.tripId}`); } });
    }
  }, [recent, qc, go]);
  useEffect(() => {
    if (!chats) return;
    const before = unread.current;
    unread.current = new Map(chats.map((c) => [c.providerId, c.unread]));
    // Un aviso nuevo no espera la próxima vuelta de la actividad.
    const alarms = chats.reduce((n, c) => n + c.unreadReports, 0), more = alarms > reports.current;
    reports.current = alarms;
    if (!before) return;
    if (more) void qc.invalidateQueries({ queryKey: ['activity-now'] });
    for (const c of chats) {
      const looking = view.open && !document.hidden && (me.role === 'PROVEEDOR' || view.providerId === c.providerId);
      // Los avisos ya salen por la actividad.
      if (c.unread > (before.get(c.providerId) ?? 0) && c.lastKind === 'TEXTO' && !c.lastFromOffice === (me.role !== 'PROVEEDOR') && !looking)
        notify({ id: `chat:${c.providerId}`, icon: <MessageCircle size={18} />, title: me.role === 'PROVEEDOR' ? 'Administración' : c.providerName, text: c.lastBody ?? '', go: () => openChat(c.providerId) });
    }
  }, [chats, view, me.role, qc]);
  // Se ofrece una vez por equipo; después queda en Ajustes.
  const push = usePush().state, there = useLocation().pathname.startsWith('/ajustes');
  useEffect(() => {
    if (push !== 'apagadas' || there || offered.get()) return;
    notify({ id: 'push', stay: true, icon: <BellRing size={18} />, title: 'Activar notificaciones', text: 'También con el teléfono bloqueado', onClose: offered.set, go: () => { offered.set(); enablePush().catch((e: unknown) => toast(errorText(e), true)); } });
    return () => dismiss('push');
  }, [push, there]);
  useEffect(() => clearNotices, []);
}
