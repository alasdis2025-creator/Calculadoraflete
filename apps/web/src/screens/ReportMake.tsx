import { useState } from 'react';
import { FileText, TriangleAlert } from 'lucide-react';
import { nameOf } from '../lib/fleet.ts';
import { date, dayPy, int, km } from '../lib/format.ts';
import { amounts, FORMAT, MAX_SHEETS, span, sumOf, useMakeReport } from '../lib/report.ts';
import { useMe } from '../lib/session.tsx';
import type { ReportFormat, TripReportRow } from '../lib/types.ts';
import { Changes, FormDialog } from '../ui/dialog.tsx';
import { Check, Segmented } from '../ui/kit.tsx';
import { toast } from '../ui/toast.tsx';

const SHOWN = 4;
/** Saca un reporte de los viajes elegidos. Los que ya tenían uno se avisan antes, y repetirlos se confirma. */
export function MakeReport({ rows, from, to, prices, onClose, onDone }: { rows: TripReportRow[]; /** Las fechas elegidas; vacías, las de los viajes. */ from: string; to: string; prices: boolean; onClose: () => void; onDone: () => void }) {
  const me = useMe(), { run, step } = useMakeReport(), [pick, setPick] = useState<ReportFormat>(rows.length === 1 ? 'HOJAS' : 'LISTA'), [all, setAll] = useState(false), [sure, setSure] = useState(false);
  const old = rows.filter((t) => t.report), mixed = old.length > 0 && old.length < rows.length, used = mixed && !all ? rows.filter((t) => !t.report) : rows, again = old.length > 0 && !(mixed && !all);
  const sum = sumOf(used), many = used.length > MAX_SHEETS, format = many ? 'LISTA' : pick, days = used.flatMap((t) => (t.startedAt ? [dayPy(t.startedAt)] : [])).sort(), total = amounts(sum.amountMinor);
  return (
    <FormDialog title="Sacar reporte" submit={again ? 'Volver a sacar' : 'Sacar reporte'} icon={<FileText size={19} />} disabled={again && !sure} onClose={onClose}
      onSubmit={async () => { await run({ ids: used.map((t) => t.id), format, from, to, again }); toast('Reporte guardado en Hechos'); onDone(); }}>
      {mixed && <Segmented grid label="Qué viajes" value={all ? 'todos' : 'nuevos'} onChange={(v) => { setAll(v === 'todos'); setSure(false); }} options={[{ value: 'nuevos', label: 'Sin reporte', count: rows.length - old.length }, { value: 'todos', label: 'Todos', count: rows.length }]} />}
      <Changes items={[
        { label: 'Fechas', to: span(from || days[0] || dayPy(Date.now()), to || days.at(-1) || dayPy(Date.now())) }, { label: 'Viajes', to: int(used.length) }, { label: 'Recorrido', to: km(sum.distanceM) },
        ...(prices ? [{ label: sum.unpriced ? `Total · ${int(sum.unpriced)} sin precio` : 'Total', to: total || '—', strong: true }] : []),
      ]} />
      {!many && <Segmented grid label="Formato" value={format} onChange={setPick} options={(Object.keys(FORMAT) as ReportFormat[]).map((value) => ({ value, label: FORMAT[value] }))} />}
      {again && <section className="rounded-2xl bg-amber-50 px-4 py-3 text-amber-900" data-field>
        <h3 className="flex items-center gap-2 text-body font-semibold"><TriangleAlert size={16} aria-hidden />{old.length === 1 ? 'Este viaje ya tiene reporte' : `${int(old.length)} viajes ya tienen reporte`}</h3>
        <ul className="mt-1.5 space-y-0.5 text-meta tabular-nums">{old.slice(0, SHOWN).map((t) => <li key={t.id} className="flex justify-between gap-3"><span className="truncate">{nameOf(t)}{t.startedAt && ` · ${date(t.startedAt).slice(0, 5)}`}</span><span className="shrink-0">{t.report!.code} · {date(t.report!.at).slice(0, 5)} · {t.report!.byName}</span></li>)}{old.length > SHOWN && <li>y {int(old.length - SHOWN)} más</li>}</ul>
        <div className="mt-1 [&>label]:text-amber-900"><Check label={me.role === 'PROVEEDOR' ? 'Sí, repetirlo. Se avisa al administrador' : 'Sí, repetirlo'} checked={sure} onChange={setSure} /></div>
      </section>}
      {step && <p role="status" className="text-meta tabular-nums text-ink-600">Mapa {step.n} de {step.of}</p>}
    </FormDialog>
  );
}
