import { useRef, useState } from 'react';
import { BellRing, Database, Info, Map as MapIcon, Route, SatelliteDish, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { NO_DATA } from '../../lib/format.ts';
import { groups, paramText, parseParam, YES, type Group } from '../../lib/params.ts';
import { refresh, useSettings } from '../../lib/queries.ts';
import { api, refreshMe, useMe } from '../../lib/session.tsx';
import { Button, cx, ErrorState, Loading, Switch } from '../../ui/kit.tsx';
import { Appear, useAppear } from '../../ui/motion.tsx';
import { Confirm } from '../../ui/dialog.tsx';
import { toast } from '../../ui/toast.tsx';
import { SectionHead } from './Catalog.tsx';

const ICON: Record<string, LucideIcon> = { tracking: SatelliteDish, validation: Route, alerts: BellRing, map: MapIcon, retention: Database };
export function Params() {
  const q = useSettings(), box = useRef<HTMLDivElement>(null);
  useAppear(box, { from: { y: 20 }, each: 0.08 });
  return <>
    <SectionHead title="Parámetros" />
    {q.error ? <div className="card"><ErrorState error={q.error} retry={q.refetch} /></div> : !q.data ? <div className="card"><Loading /></div>
      : <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1"><div ref={box} className="gap-4 xl:columns-2">{groups(q.data).map((g) => <GroupCard key={g.key} g={g} values={q.data[g.key] ?? {}} />)}</div></div>}
  </>;
}

function GroupCard({ g, values }: { g: Group; values: Record<string, unknown> }) {
  const Icon = ICON[g.key] ?? SlidersHorizontal, me = useMe(), canEdit = me.can('params.edit'), qc = useQueryClient(), [edits, setEdits] = useState<Record<string, string>>({}), [confirming, setConfirming] = useState(false);
  const shown = (key: string) => edits[key] ?? paramText(g.fields.find((f) => f.key === key)!, values[key]);
  const errors = Object.fromEntries(g.fields.flatMap((f) => { if (edits[f.key] === undefined) return []; const r = parseParam(f, edits[f.key]!); return 'error' in r ? [[f.key, r.error]] : []; }));
  const changed = g.fields.filter((f) => edits[f.key] !== undefined && edits[f.key]!.trim() !== paramText(f, values[f.key]));
  const text = (f: (typeof g.fields)[number], v: string) => (v ? `${v}${f.unit ? ` ${f.unit}` : ''}` : f.empty ?? NO_DATA);
  return (
    <section className="card mb-4 min-w-0 break-inside-avoid">
      <header className="flex min-h-14 items-center gap-3 border-b border-ink-100 px-5"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon size={17} /></span><h3 className="min-w-0 flex-1 text-sm font-semibold text-ink-900">{g.title}</h3>
        {canEdit && changed.length > 0 && <Appear as="div" from={{ x: 14 }} className="flex gap-2"><Button small onClick={() => setEdits({})}>Descartar</Button><Button small kind="primary" disabled={Object.keys(errors).length > 0} onClick={() => setConfirming(true)}>Guardar</Button></Appear>}</header>
      <div className="divide-y divide-ink-100 px-5">{g.fields.map((f) => { const id = `${g.key}-${f.key}`, on = changed.includes(f), wrong = errors[f.key]; return (
        <div key={f.key} className="flex min-h-12 flex-wrap items-center gap-x-4 py-1.5"><label htmlFor={id} data-tip={f.tip} className={cx('min-w-0 flex-1 text-body transition-colors', on ? 'font-semibold text-brand-700' : 'text-ink-700')}>{f.label}{f.tip && <Info size={13} aria-hidden className="ml-1.5 inline align-[-2px] text-ink-400" />}</label>
          {f.toggle ? <Switch label="" aria={f.label} className="!w-auto" busy={!canEdit} on={shown(f.key) === YES} onChange={(v) => setEdits((x) => ({ ...x, [f.key]: v ? YES : 'No' }))} /> : <span className={cx('control flex !w-40 items-center gap-2 focus-within:!shadow-[inset_0_0_0_2px_#17729E]', f.text && '!w-full')} data-on={on}><input id={id} disabled={!canEdit} aria-invalid={!!wrong || undefined} aria-describedby={wrong ? `${id}-n` : undefined} type={f.secret && edits[f.key] ? 'password' : 'text'} autoComplete="off" onFocus={(e) => { if (f.secret) e.target.select(); }} inputMode={f.text ? 'url' : 'decimal'} placeholder={f.empty} value={shown(f.key)} onChange={(e) => setEdits((x) => ({ ...x, [f.key]: e.target.value }))} className="min-w-0 flex-1 bg-transparent font-semibold tabular-nums text-ink-900 outline-none placeholder:font-normal placeholder:text-ink-500" />{f.unit && <span aria-hidden className="shrink-0 text-meta text-ink-500">{f.unit}</span>}</span>}
          {wrong && <p id={`${id}-n`} className="w-full pb-1 text-right text-meta font-semibold text-red-700">{wrong}</p>}</div>); })}</div>
      {confirming && <Confirm title={`Cambiar ${g.title.toLowerCase()}`} submit="Guardar" onClose={() => setConfirming(false)} changes={changed.map((f) => ({ label: f.label, from: text(f, paramText(f, values[f.key])), to: text(f, f.secret && edits[f.key]!.trim() ? 'Nueva' : edits[f.key]!.trim()) }))}
        onConfirm={async () => {
          const body = Object.fromEntries(changed.map((f) => { const r = parseParam(f, edits[f.key]!); return [f.key, 'value' in r ? r.value : null]; }));
          await api.put(`/settings/${g.key}`, body);
          await Promise.all([refresh(qc, 'settings'), refreshMe()]);
          setEdits({});
          toast('Parámetros guardados');
        }}>{g.warn && changed.some((f) => edits[f.key]!.trim()) && <p className="text-ink-600">{g.warn}</p>}</Confirm>}
    </section>
  );
}
