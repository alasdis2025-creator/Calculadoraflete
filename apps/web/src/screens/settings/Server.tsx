import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleAlert, Cpu, Database, HardDrive, PowerOff, RefreshCw, Route, TriangleAlert, Wifi, type LucideIcon } from 'lucide-react';
import { dateTime, time } from '../../lib/format.ts';
import { isDown, until, type Level, type ServerHealth, type ServerStatus } from '../../lib/server.ts';
import { api } from '../../lib/session.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { Button, cx, ErrorState, Loading, Notice, Segmented, useNow } from '../../ui/kit.tsx';
import { toast } from '../../ui/toast.tsx';
import { SectionHead } from './Catalog.tsx';

const ICON: Record<string, LucideIcon> = { base: Database, internet: Wifi, km: Route, disco: HardDrive, memoria: Cpu };
const TONE: Record<Level, string> = { OK: 'bg-emerald-50 text-emerald-700', AVISO: 'bg-amber-50 text-amber-800', FALLA: 'bg-red-50 text-red-700' };
const MARK: Record<Level, LucideIcon> = { OK: Check, AVISO: CircleAlert, FALLA: TriangleAlert };

function RestartDialog({ windows, onClose }: { windows: boolean; onClose: () => void }) {
  const qc = useQueryClient(), [minutes, setMinutes] = useState('5');
  return (
    <FormDialog title="Reiniciar el servidor" submit="Programar" icon={<RefreshCw size={18} />} onClose={onClose} onSubmit={async () => { await api.post('/server/restart', { minutes: Number(minutes) }); toast('Reinicio programado'); await qc.invalidateQueries({ queryKey: ['servidor'] }); }}>
      <Segmented grid label="Cuándo" value={minutes} options={[['2', '2 min'], ['5', '5 min'], ['15', '15 min'], ['30', '30 min']].map(([value, label]) => ({ value: value!, label: label! }))} onChange={setMinutes} />
      <p className="text-body text-ink-600">Se puede seguir usando: lo que se cargue sale al volver.</p>
      {windows && <Notice>Esto no reinicia Windows: eso se hace en la PC.</Notice>}
    </FormDialog>
  );
}

const OFF = 'Todo queda guardado y sale solo al volver';
const Off = () => <section aria-label="Estado" className="flex shrink-0 items-center gap-4 rounded-[20px] bg-linear-to-br from-ink-600 to-ink-800 p-6 text-white shadow-e2 max-md:p-5"><span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/15"><PowerOff size={26} strokeWidth={1.75} /></span><div className="min-w-0"><p className="text-[24px] font-light leading-tight tracking-[-.01em]">Apagado</p><p className="mt-0.5 text-meta text-white/80">{OFF}</p></div></section>;

export function Server() {
  const qc = useQueryClient(), now = useNow(15_000), [open, setOpen] = useState(false);
  const status = useQuery({ queryKey: ['servidor', 'estado'], refetchInterval: 15_000, queryFn: ({ signal }) => api.get<ServerStatus>('/server/status', undefined, signal) });
  const health = useQuery({ queryKey: ['servidor', 'salud'], refetchInterval: 30_000, queryFn: ({ signal }) => api.get<ServerHealth>('/server/health', undefined, signal) });
  const s = status.data, h = health.data, error = status.error ?? health.error, lost = isDown(status.error), level: Level = lost ? 'FALLA' : h?.level ?? 'OK', Mark = MARK[level];
  const cancel = async () => { await api.post('/server/restart/cancel', {}); await qc.invalidateQueries({ queryKey: ['servidor'] }); };
  if (lost && (!s || !h)) return <><SectionHead title="Servidor" /><Off /></>;
  if (!s || !h) return <><SectionHead title="Servidor" /><div className="card">{error ? <ErrorState error={error} retry={() => { void status.refetch(); void health.refetch(); }} /> : <Loading rows={4} />}</div></>;
  return <>
    <SectionHead title="Servidor" right={!s.restartAt && <Button kind="primary" icon={<RefreshCw size={16} aria-hidden />} disabled={!s.canRestart || lost} title={s.canRestart ? undefined : 'Falta instalar el arranque automático'} onClick={() => setOpen(true)}>Reiniciar</Button>} />
    <section aria-label="Estado" className="relative shrink-0 overflow-hidden rounded-[20px] bg-linear-to-br from-brand-500 to-brand-800 p-6 text-white shadow-e2 max-md:p-5">
      <img src="/marca-alas.png" alt="" width={256} height={201} className="pointer-events-none absolute -right-3 top-1/2 h-[92%] w-auto max-w-none -translate-y-1/2 select-none opacity-[.14]" />
      <div className="relative flex items-center gap-4"><span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/15"><Mark size={26} strokeWidth={1.75} /></span>
        <div className="min-w-0"><p className="text-[24px] font-light leading-tight tracking-[-.01em]">{lost ? 'Apagado' : h.summary ?? 'En línea'}</p><p className="mt-0.5 text-meta tabular-nums text-white/80">{lost ? OFF : `Desde ${dateTime(s.startedAt)}${h.checkedAt ? ` · Revisado ${time(h.checkedAt)}` : ''}`}</p></div></div>
      {s.restartAt && !lost && <div className="relative mt-5 flex flex-wrap items-center gap-3 rounded-2xl bg-white/15 py-2 pl-4 pr-2 text-body font-semibold"><span className="min-w-0 flex-1">Se reinicia {until(s.restartAt, now)}</span><button type="button" onClick={() => void cancel()} className="h-10 rounded-xl bg-white px-4 text-brand-800 transition hover:bg-brand-50 active:scale-95">Cancelar</button></div>}
    </section>
    {h.checks && !lost && <ul aria-label="Revisiones" className="grid shrink-0 grid-cols-5 gap-3 max-xl:grid-cols-3 max-md:grid-cols-2">{h.checks.map((c) => { const Icon = ICON[c.id] ?? Check; return (
      <li key={c.id} className="card flex items-center gap-3 p-4 max-md:last:col-span-2"><span aria-hidden className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-xl', TONE[c.level])}><Icon size={18} strokeWidth={1.75} /></span><span className="min-w-0"><b className="block truncate text-body font-semibold text-ink-900">{c.value}</b><span className="block truncate text-meta text-ink-500">{c.label}</span></span></li>); })}</ul>}
    {!!h.entries?.length && <section aria-label="Diario" className="card shrink-0 overflow-hidden"><header className="flex h-14 items-center px-5"><h3 className="text-sm font-semibold text-ink-900">Diario</h3></header>
      <ul>{h.entries.map((x, i) => { const Icon = MARK[x.level]; return <li key={`${x.at}${i}`} className="flex min-h-14 items-center gap-3 border-t border-ink-100 px-5 py-2.5"><span aria-hidden className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-lg', TONE[x.level])}><Icon size={15} /></span><span className="min-w-0 flex-1"><b className="block text-body font-semibold text-ink-900">{x.text}</b>{x.did && <span className="block text-meta text-ink-500">{x.did}</span>}</span><time dateTime={x.at} className="shrink-0 text-meta tabular-nums text-ink-500">{dateTime(x.at)}</time></li>; })}</ul></section>}
    {open && <RestartDialog windows={!!s.windowsRestart} onClose={() => setOpen(false)} />}
  </>;
}
