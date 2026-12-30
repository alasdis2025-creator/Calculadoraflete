// Datos: viajes de prueba para mostrar el sistema, y borrar todo para empezar de verdad.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseZap, Eraser, Play, Trash2 } from 'lucide-react';
import { api } from '../../lib/session.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { Badge, Button, Card, ErrorState, Field, Input, Loading, Notice } from '../../ui/kit.tsx';
import { toast } from '../../ui/toast.tsx';
import type { Tone } from '../../lib/labels.ts';
import { SectionHead } from './Catalog.tsx';

type State = 'VACIA' | 'CARGANDO' | 'CON_DATOS';
type Scope = 'HISTORIAL' | 'TODO';
interface DataInfo { enabled: boolean; state: State; demo: boolean; counts: { trips: number; trucks: number; providers: number; settlements: number; messages: number } }
const KEY = ['data-info'];
const STATE: Record<State, { label: string; tone: Tone }> = { VACIA: { label: 'Vacío', tone: 'slate' }, CARGANDO: { label: 'Cargando', tone: 'brand' }, CON_DATOS: { label: 'Con datos', tone: 'green' } };
const COUNTS: [keyof DataInfo['counts'], string][] = [['providers', 'Proveedores'], ['trucks', 'Camiones'], ['trips', 'Viajes'], ['settlements', 'Pagos'], ['messages', 'Mensajes']];
const WIPE: Record<Scope, { title: string; submit: string; goes: string; stays: string }> = {
  HISTORIAL: { title: 'Borrar historial', submit: 'Borrar historial', goes: 'Viajes, recorridos, pagos, alertas, mensajes y auditoría.', stays: 'Proveedores, camiones, conductores, lugares, tarifas y usuarios.' },
  TODO: { title: 'Empezar de cero', submit: 'Borrar todo', goes: 'El historial y también proveedores, camiones, conductores, lugares, rutas, tarifas, rastreadores y las cuentas que no son de administrador.', stays: 'Los administradores, los parámetros y la app publicada.' },
};

function WipeDialog({ scope, onClose }: { scope: Scope; onClose: () => void }) {
  const qc = useQueryClient(), w = WIPE[scope], [word, setWord] = useState(''), [password, setPassword] = useState('');
  return (
    <FormDialog title={w.title} submit={w.submit} danger disabled={word !== 'BORRAR' || !password} onClose={onClose} onSubmit={async () => {
      await api.post('/data/wipe', { scope, confirm: word, password });
      toast(scope === 'TODO' ? 'Listo para empezar' : 'Historial borrado'); void qc.resetQueries();
    }}>
      <dl className="space-y-3 text-body"><div data-field><dt className="font-semibold text-red-700">Se borra</dt><dd className="text-ink-700">{w.goes}</dd></div><div data-field><dt className="font-semibold text-ink-900">Queda</dt><dd className="text-ink-700">{w.stays}</dd></div></dl>
      <Notice tone="red">No se puede deshacer.</Notice>
      <Field label="Escribí BORRAR" required><Input value={word} autoCapitalize="characters" maxLength={10} onChange={(e) => setWord(e.target.value.toUpperCase())} /></Field>
      <Field label="Tu contraseña" required><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </FormDialog>
  );
}

export function DataTools() {
  const qc = useQueryClient(), [open, setOpen] = useState<Scope | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState<unknown>(null);
  const q = useQuery<DataInfo>({ queryKey: KEY, queryFn: ({ signal }) => api.get<DataInfo>('/data', undefined, signal) }), d = q.data;
  const demo = async (on: boolean) => { setBusy(true); setFailed(null); try { await (on ? api.post('/data/demo') : api.post('/data/demo/stop')); toast(on ? 'Demostración en marcha' : 'Demostración quitada'); await qc.invalidateQueries(); } catch (e) { setFailed(e); } finally { setBusy(false); } };
  if (!d) return <><SectionHead title="Datos" /><div className="card">{q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} />}</div></>;
  const used = d.state === 'CON_DATOS';
  return <>
    <SectionHead title="Datos" right={<Badge tone={STATE[d.state].tone} dot>{STATE[d.state].label}</Badge>} />
    <section aria-label="Cantidades" className="card grid shrink-0 grid-cols-5 max-md:grid-cols-3">{COUNTS.map(([k, label]) => <div key={k} className="px-5 py-4"><b className="block text-2xl font-light tabular-nums tracking-tight text-ink-900">{d.counts[k]}</b><span className="text-meta text-ink-500">{label}</span></div>)}</section>
    <Card title="Demostración" className="shrink-0">
      <div className="flex flex-wrap items-center gap-4"><p className="min-w-60 flex-1 text-body text-ink-700">Viajes de prueba con tus camiones. No entran en pagos ni reportes.</p>
        {d.demo ? <Button icon={<Eraser size={16} aria-hidden />} busy={busy} onClick={() => { void demo(false); }}>Quitar</Button> : <Button kind="primary" icon={<Play size={16} aria-hidden />} busy={busy} disabled={!d.counts.trucks} onClick={() => { void demo(true); }}>Iniciar</Button>}</div>
      {failed !== null && <ErrorState compact error={failed} />}
    </Card>
    {d.enabled && <>
      <Card title="Borrar" className="shrink-0">
        <ul className="divide-y divide-ink-100">{([['HISTORIAL', Eraser], ['TODO', Trash2]] as const).map(([scope, Icon]) => (
          <li key={scope} className="flex flex-wrap items-center gap-4 py-3 first:pt-0 last:pb-0"><div className="min-w-60 flex-1"><b className="block text-body font-semibold text-ink-900">{WIPE[scope].title}</b><span className="text-meta text-ink-500">Queda: {WIPE[scope].stays.charAt(0).toLowerCase() + WIPE[scope].stays.slice(1)}</span></div>
            <Button kind={scope === 'TODO' ? 'danger' : 'secondary'} icon={<Icon size={16} aria-hidden />} disabled={!used} onClick={() => setOpen(scope)}>{WIPE[scope].submit}</Button></li>))}</ul>
      </Card>
      <Notice><span className="inline-flex items-center gap-2"><DatabaseZap size={15} aria-hidden />Antes de trabajar con pagos reales, apagá estas herramientas en el servidor.</span></Notice></>}
    {open && <WipeDialog scope={open} onClose={() => setOpen(null)} />}
  </>;
}
