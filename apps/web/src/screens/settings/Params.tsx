import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { NO_DATA } from '../../lib/format.ts';
import { groups, paramText, parseParam, type Group } from '../../lib/params.ts';
import { refresh, useSettings } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import { Button, Card, ErrorState, Field, Input, Loading } from '../../ui/kit.tsx';
import { Confirm } from '../../ui/dialog.tsx';
import { toast } from '../../ui/toast.tsx';
import { SectionHead } from './Catalog.tsx';

export function Params() {
  const q = useSettings();
  return <>
    <SectionHead title="Parámetros" />
    {q.error ? <div className="card"><ErrorState error={q.error} retry={q.refetch} /></div> : !q.data ? <div className="card"><Loading /></div>
      : <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto pb-1 xl:grid-cols-2">{groups(q.data).map((g) => <GroupCard key={g.key} g={g} values={q.data[g.key] ?? {}} />)}</div>}
  </>;
}

function GroupCard({ g, values }: { g: Group; values: Record<string, unknown> }) {
  const me = useMe(), canEdit = me.can('params.edit'), qc = useQueryClient(), [edits, setEdits] = useState<Record<string, string>>({}), [confirming, setConfirming] = useState(false);
  const shown = (key: string) => edits[key] ?? paramText(g.fields.find((f) => f.key === key)!, values[key]);
  const errors = Object.fromEntries(g.fields.flatMap((f) => { if (edits[f.key] === undefined) return []; const r = parseParam(f, edits[f.key]!); return 'error' in r ? [[f.key, r.error]] : []; }));
  const changed = g.fields.filter((f) => edits[f.key] !== undefined && edits[f.key]!.trim() !== paramText(f, values[f.key]));
  const text = (f: (typeof g.fields)[number], v: string) => (v ? `${v}${f.unit ? ` ${f.unit}` : ''}` : f.empty ?? NO_DATA);
  return (
    <Card title={g.title} className="self-start" right={canEdit && changed.length > 0 && <span className="flex gap-2"><Button small onClick={() => setEdits({})}>Descartar</Button><Button small kind="primary" disabled={Object.keys(errors).length > 0} onClick={() => setConfirming(true)}>Guardar cambios</Button></span>}>
      <div className="grid gap-x-3.5 gap-y-3 sm:grid-cols-2">{g.fields.map((f) => (
        <Field key={f.key} label={f.unit ? `${f.label} (${f.unit})` : f.label} required tip={f.tip} error={errors[f.key]} className={f.text ? 'col-span-full' : ''}>
          <Input disabled={!canEdit} inputMode={f.text ? 'url' : 'decimal'} placeholder={f.empty} value={shown(f.key)} onChange={(e) => setEdits((x) => ({ ...x, [f.key]: e.target.value }))} />
        </Field>
      ))}</div>
      {confirming && <Confirm title={`Cambiar ${g.title.toLowerCase()}`} submit="Guardar" onClose={() => setConfirming(false)} changes={changed.map((f) => ({ label: f.label, from: text(f, paramText(f, values[f.key])), to: text(f, edits[f.key]!.trim()) }))}
        onConfirm={async () => {
          const body = Object.fromEntries(changed.map((f) => { const r = parseParam(f, edits[f.key]!); return [f.key, 'value' in r ? r.value : null]; }));
          await api.put(`/settings/${g.key}`, body);
          await refresh(qc, 'settings');
          setEdits({});
          toast('Parámetros guardados');
        }}>{g.warn && changed.some((f) => edits[f.key]!.trim()) && <p className="text-ink-600">{g.warn}</p>}</Confirm>}
    </Card>
  );
}
