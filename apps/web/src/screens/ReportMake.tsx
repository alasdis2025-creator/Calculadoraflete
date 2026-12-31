import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { date, dayPy, int, km } from '../lib/format.ts';
import { MAX_SHEETS, span, sumOf, useMakeReport } from '../lib/report.ts';
import { useMe } from '../lib/session.tsx';
import type { ReportFormat, TripReportRow } from '../lib/types.ts';
import { FormDialog } from '../ui/dialog.tsx';
import { Check, Segmented } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';
import { ReportHead } from './ReportHead.tsx';

const SHOWN = 4;
/** Saca un reporte de los viajes elegidos. Los que ya tenían uno se avisan antes, y repetirlos se confirma. */
export function MakeReport({ rows, from, to, prices, onClose, onDone }: { rows: TripReportRow[]; /** Las fechas elegidas; vacías, las de los viajes. */ from: string; to: string; prices: boolean; onClose: () => void; onDone: () => void }) {
  const me = useMe(), { run, step } = useMakeReport(), [all, setAll] = useState(false), [sure, setSure] = useState(false);
  const old = rows.filter((t) => t.report), mixed = old.length > 0 && old.length < rows.length, used = mixed && !all ? rows.filter((t) => !t.report) : rows, again = old.length > 0 && !(mixed && !all);
  const sum = sumOf(used), format: ReportFormat = used.length > MAX_SHEETS ? 'LISTA' : 'HOJAS' /* una hoja por viaje; pasado el tope, la planilla */, days = used.flatMap((t) => (t.startedAt ? [dayPy(t.startedAt)] : [])).sort(), owners = [...new Set(used.map((t) => t.providerName))];
  return (
    <FormDialog title="Sacar reporte" submit={again ? 'Volver a sacar' : 'Sacar reporte'} disabled={again && !sure} onClose={onClose}
      banner={<ReportHead who={owners.length === 1 ? owners[0]! : 'Varios proveedores'} dates={span(from || days[0] || dayPy(Date.now()), to || days.at(-1) || dayPy(Date.now()))} count={used.length} distanceM={sum.distanceM} amountMinor={prices ? sum.amountMinor : null} note={prices && sum.unpriced ? `${int(sum.unpriced)} sin precio` : undefined} />}
      onSubmit={async () => { await run({ ids: used.map((t) => t.id), format, from, to, again }); toast('Reporte guardado en Hechos'); onDone(); }}>
      {mixed && <Segmented grid label="Qué viajes" value={all ? 'todos' : 'nuevos'} onChange={(v) => { setAll(v === 'todos'); setSure(false); }} options={[{ value: 'nuevos', label: 'Sin reporte', count: rows.length - old.length }, { value: 'todos', label: 'Todos', count: rows.length }]} />}
      {!again && <ul className="divide-y divide-ink-100">{used.slice(0, SHOWN).map((t) => <li key={t.id} data-field className="flex items-center gap-3 py-2 text-body first:pt-0"><span className="min-w-0 flex-1 truncate font-semibold text-ink-900">{nameOf(t)}</span><span className="shrink-0 tabular-nums text-ink-600">{t.startedAt && `${date(t.startedAt).slice(0, 5)} · `}{km(t.recognizedM ?? t.gpsM)}</span></li>)}{used.length > SHOWN && <li className="pt-2 text-meta text-ink-500">y {int(used.length - SHOWN)} más</li>}</ul>}
      {again && <section className="rounded-2xl bg-amber-50 px-4 py-3 text-amber-900" data-field>
        <h3 className="flex items-center gap-2 text-body font-semibold"><TriangleAlert size={16} aria-hidden />{old.length === 1 ? 'Este viaje ya tiene reporte' : `${int(old.length)} viajes ya tienen reporte`}</h3>
        <ul className="mt-1.5 space-y-0.5 text-meta tabular-nums">{old.slice(0, SHOWN).map((t) => <li key={t.id} className="flex justify-between gap-3"><span className="truncate">{nameOf(t)}{t.startedAt && ` · ${date(t.startedAt).slice(0, 5)}`}</span><span className="shrink-0">{t.report!.code} · {date(t.report!.at).slice(0, 5)} · {t.report!.byName}</span></li>)}{old.length > SHOWN && <li>y {int(old.length - SHOWN)} más</li>}</ul>
        <div className="mt-1 [&>label]:text-amber-900"><Check label={me.role === 'PROVEEDOR' ? 'Sí, repetirlo. Se avisa al administrador' : 'Sí, repetirlo'} checked={sure} onChange={setSure} /></div>
      </section>}
      {step && <p role="status" className="text-meta tabular-nums text-ink-600">Mapa {step.n} de {step.of}</p>}
    </FormDialog>
  );
}
