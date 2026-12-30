// Próximas salidas: cuenta regresiva en el mapa y aviso en cualquier pantalla.
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Play, Timer } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { countdown, dateTime } from '../lib/format.ts';
import { api, useMe } from '../lib/session.tsx';
import type { Upcoming } from '../lib/types.ts';
import { cx, useNow } from '../ui/kit.tsx';
import { Appear } from '../ui/motion.tsx';
import { dismiss, notify } from '../ui/toast.tsx';

const MIN = 60_000, SOON = 30 * MIN, DAY = 1440 * MIN;
export const useUpcoming = () => { const me = useMe(); return useQuery({ queryKey: ['/trips', 'upcoming'], enabled: me.can('trips.start'), refetchInterval: 20_000, queryFn: ({ signal }) => api.get<{ items: Upcoming[] }>('/trips/upcoming', undefined, signal).then((r) => r.items) }).data; };
/** Corre cada segundo. Al lector de pantalla se le dice la hora, no cada número. */
function Countdown({ at }: { at: string }) {
  const left = Date.parse(at) - useNow(1_000);
  return <><span aria-hidden className="tabular-nums">{countdown(left)}</span><span className="sr-only">{dateTime(at)}</span></>;
}

export type Stage = 'nuevo' | 'pronto' | 'ya';
/** Qué corresponde avisar de una salida, si corresponde algo. */
export function stageOf(leftMs: number, fresh: boolean): Stage | null {
  if (leftMs <= 0) return leftMs > -15 * MIN ? 'ya' : null;
  return leftMs <= SOON ? 'pronto' : fresh ? 'nuevo' : null;
}
/** Avisa el viaje nuevo al proveedor, la cuenta regresiva de la última media hora y la hora de salir. */
export function DepartureNotices() {
  const me = useMe(), go = useNavigate(), items = useUpcoming(), now = useNow(5_000), known = useRef<Set<string> | null>(null), told = useRef(new Map<string, Stage>());
  useEffect(() => {
    if (!items) return;
    const first = !known.current, had = known.current ??= new Set(), here = new Set(items.map((t) => t.id));
    for (const t of items) {
      const stage = stageOf(Date.parse(t.scheduledFor) - now, !first && !had.has(t.id) && me.role === 'PROVEEDOR'), before = told.current.get(t.id);
      had.add(t.id);
      if (!stage || stage === before) continue;
      if (before) dismiss(`salida:${before}:${t.id}`);
      told.current.set(t.id, stage);
      notify({ id: `salida:${stage}:${t.id}`, stay: stage === 'ya', icon: stage === 'ya' ? <Play size={18} fill="currentColor" /> : stage === 'pronto' ? <Timer size={18} /> : <CalendarClock size={18} />,
        title: stage === 'nuevo' ? `${nameOf(t)} · Viaje programado` : stage === 'ya' ? `${nameOf(t)} · Hora de salir` : <>{nameOf(t)} sale en <Countdown at={t.scheduledFor} /></>,
        text: stage === 'nuevo' ? `Sale ${dateTime(t.scheduledFor)}` : [t.driverName, me.role !== 'PROVEEDOR' && t.providerName].filter(Boolean).join(' · '), go: () => { void go(`/?camion=${t.truckId}&iniciar=1`); } });
    }
    // Ya salió o se anuló.
    for (const [id, stage] of told.current) if (!here.has(id)) { dismiss(`salida:${stage}:${id}`); told.current.delete(id); }
  }, [items, now, me.role, go]);
  return null;
}

/** La salida más cercana de las próximas 24 horas, sobre el botón de iniciar. */
export function NextDeparture({ onStart }: { onStart: (truckId: string) => void }) {
  const now = useNow(5_000), list = useUpcoming()?.filter((t) => Date.parse(t.scheduledFor) - now < DAY), t = list?.[0];
  if (!t) return null;
  const late = Date.parse(t.scheduledFor) <= now;
  return (
    <Appear key={t.id} from={{ y: 14, scale: 0.9 }} origin="50% 100%"><button type="button" data-salida onClick={() => onStart(t.truckId)} title={`${t.driverName} · ${dateTime(t.scheduledFor)}`} className="panel flex h-11 items-center gap-2.5 !rounded-full py-1 pl-1.5 pr-4 text-body transition-transform duration-200 hover:scale-[1.03] active:scale-95">
      <span aria-hidden className={cx('grid h-8 w-8 place-items-center rounded-full text-white', late ? 'bg-amber-600' : 'bg-linear-to-br from-brand-500 to-brand-700')}><Timer size={16} /></span>
      <span className="whitespace-nowrap text-ink-600"><b className="font-semibold text-ink-900">{nameOf(t)}</b> {late ? '' : 'sale en '}<b className={cx('font-semibold', late ? 'text-amber-600' : 'text-brand-700')}><Countdown at={t.scheduledFor} /></b></span>
      {list.length > 1 && <span className="rounded-full bg-brand-50 px-2 text-meta font-semibold text-brand-700" aria-label={`y ${list.length - 1} más`}>+{list.length - 1}</span>}
    </button></Appear>
  );
}
