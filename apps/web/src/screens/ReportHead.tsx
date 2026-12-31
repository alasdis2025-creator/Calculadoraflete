import type { ReactNode } from 'react';
import { CalendarDays, Route, Truck } from 'lucide-react';
import { int, km, money } from '../lib/format.ts';
import { amounts } from '../lib/report.ts';
import type { Currency } from '@alas/core/types';
import { Num } from '../ui/motion.tsx';

const pyg = (v: number | null | undefined) => money(v, 'PYG'), trips = (n: number | null | undefined) => `${int(n)} ${n === 1 ? 'viaje' : 'viajes'}`;
const Pill = ({ icon: Icon, children }: { icon: typeof Route; children: ReactNode }) => <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-white/14 px-2.5 text-meta font-medium"><Icon size={13} aria-hidden className="opacity-80" />{children}</span>;
/** Encabezado de un reporte: el total bien grande, y de quién, cuándo y cuánto. Sin importes, el grande son los km. */
export function ReportHead({ who, dates, count, distanceM, amountMinor, note }: { who: string | null; dates: string; count: number; distanceM: number; /** null: el rol no ve importes. */ amountMinor: Record<Currency, string> | null; note?: string | undefined }) {
  const figure = 'block text-[34px] font-light leading-none tracking-[-.02em] max-md:text-[30px]', big = amountMinor && amounts(amountMinor);
  return <>
    <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><Truck size={150} strokeWidth={0.7} className="reporte-marca absolute -bottom-9 -right-5 text-white/10" /></span>
    <div className="relative mt-1.5" data-field>{who && <p className="truncate pr-10 text-body text-white/85">{who}</p>}</div>
    <div className="relative mt-5" data-field>{big ? (amountMinor.USD === '0' ? <Num intro value={Number(amountMinor.PYG)} format={pyg} className={figure} /> : <span className="block text-2xl font-light tabular-nums">{big}</span>) : <Num intro value={distanceM} format={km} className={figure} />}
      {note && <p className="mt-1.5 text-meta text-white/85">{note}</p>}</div>
    <div className="relative mt-4 flex flex-wrap gap-1.5" data-field><Pill icon={CalendarDays}><span className="tabular-nums">{dates.replace(/\/(\d{4}) al (.+\/\1)$/, ' al $2') /* el año una sola vez, para que entre en un renglón */}</span></Pill><Pill icon={Truck}><Num value={count} format={trips} /></Pill>{big && <Pill icon={Route}><Num value={distanceM} format={km} /></Pill>}</div>
  </>;
}
