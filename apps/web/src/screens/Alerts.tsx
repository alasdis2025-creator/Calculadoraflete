import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Bell, Building2, Check, MessageCircle, Megaphone } from 'lucide-react';
import { nameOf, plateOf, fullName } from '../lib/fleet.ts';
import { openChat } from '../lib/chat.ts';
import { ago, dateTime, NO_DATA } from '../lib/format.ts';
import { ACTIVITY_KIND, ALERT_KIND, options } from '../lib/labels.ts';
import { useCatalog, useDashboard, useOptions, usePaged } from '../lib/queries.ts';
import { useKeep } from '../lib/pending.ts';
import type { AlertRow } from '../lib/types.ts';
import { Button, cx, Empty, Fact, Field, Page, Segmented, StateBadge, Textarea, useNow, Val } from '../ui/kit.tsx';
import { Dialog, DialogBody, FormDialog } from '../ui/dialog.tsx';
import { FilterBar, Pick, PickPeriod, PickRow, useFilters, type Filters } from '../ui/FilterBar.tsx';
import { DataTable, type Column } from '../ui/table.tsx';
import { action, Activity, ICON, OnRoad } from './Activity.tsx';

export function Alerts() {
  const f = useFilters('todo'), [params] = useSearchParams(), ver = params.get('ver'), view = ver === 'abiertas' || ver === 'resueltas' ? ver : 'actividad', open = useDashboard().data?.openAlerts;
  const providers = useOptions(useCatalog('providers').data, (p) => p.legalName), kinds = view === 'actividad' ? options(ACTIVITY_KIND).map((o) => { const Icon = ICON[o.value as keyof typeof ICON] ?? Megaphone; return { ...o, icon: <Icon size={15} aria-hidden /> }; }) : options(ALERT_KIND);
  return (
    <Page title="Alertas" right={<Segmented label="Mostrar" value={view} onChange={(v) => f.set({ ver: v === 'actividad' ? '' : v, estado: '' })} options={[{ value: 'actividad', label: 'Actividad' }, { value: 'abiertas', label: 'Por resolver', count: open || undefined }, { value: 'resueltas', label: 'Resueltas' }]} />}>
      <FilterBar f={f} placeholder="Camión, conductor o proveedor"
        below={<><PickRow label="Tipo" all="Todo" value={f.values.status} options={kinds} onChange={(v) => f.set({ estado: v })} />{view === 'actividad' && <OnRoad providerId={f.values.providerId} />}</>}>
        <Pick label="Proveedor" all="Todos los proveedores" icon={Building2} value={f.values.providerId} options={providers} onChange={(v) => f.set({ proveedor: v })} />
        <PickPeriod f={f} initial="todo" />
      </FilterBar>
      {view === 'actividad' ? <Activity f={f} /> : <Pending key={view} f={f} open={view === 'abiertas'} />}
    </Page>
  );
}

function Pending({ f, open }: { f: Filters; open: boolean }) {
  const now = useNow(30_000), [shown, setShown] = useState<AlertRow | null>(null), { q, providerId, truckId, status, from, to } = f.values;
  const { rows, ...list } = usePaged<AlertRow>('/alerts', { open, q, kind: status, providerId, truckId, from, to }, { refetchMs: 30_000 });
  const columns: Column<AlertRow>[] = [
    { key: 'k', head: 'Alerta', w: '168px', cell: (a) => <StateBadge meta={ALERT_KIND[a.kind]} /> },
    { key: 'd', head: 'Detalle', w: 'minmax(240px,2.4fr)', cell: (a) => <span title={a.detail}>{a.detail}</span> },
    { key: 'p', head: 'Camión', w: 'minmax(150px,1.2fr)', cell: (a) => (a.plate ? <span title={fullName(a)}><b className="block truncate font-semibold leading-tight">{nameOf(a)}</b><span className="block truncate text-meta leading-tight text-ink-500">{plateOf(a)}</span></span> : <Val>{null}</Val>) },
    { key: 'v', head: 'Proveedor', w: 'minmax(130px,1fr)', cell: (a) => <Val>{a.providerName}</Val> },
    { key: 't', head: 'Viaje', w: '96px', cell: (a) => (a.tripId ? <Link to={`/viajes/${a.tripId}`} className="font-semibold text-brand-700 hover:underline">{a.tripCode ?? 'Ver'}</Link> : <Val>{null}</Val>) },
    { key: 'a', head: 'Desde', w: '96px', cell: (a) => <time dateTime={a.createdAt} title={dateTime(a.createdAt)}>{ago(a.createdAt, now)}</time> },
    { key: 'r', head: open ? '' : 'Resolución', w: open ? '172px' : 'minmax(130px,1fr)', cell: (a) => (a.resolvedAt ? <span title={a.resolution ?? ''}>{a.resolution}</span> : <span className="flex items-center justify-end gap-2">{a.providerId && <button type="button" aria-label="Escribir al proveedor" data-tip={`Escribir a ${a.providerName ?? 'el proveedor'}`} className={cx(action, '!h-8 !w-8 hover:!translate-y-0')} onClick={(e) => { e.stopPropagation(); openChat(a.providerId); }}><MessageCircle size={17} aria-hidden /></button>}<Button kind="primary" small icon={<Check size={14} aria-hidden />} onClick={(e) => { e.stopPropagation(); setShown(a); }}>Resolver</Button></span>) },
  ];
  return <>
    <DataTable label="Alertas" rows={rows} columns={columns} rowKey={(a) => a.id} onRow={setShown} {...list}
      empty={<Empty icon={<Bell size={20} />} title={f.count ? 'Ninguna alerta coincide' : open ? 'Todo resuelto' : 'Sin alertas resueltas'} />} />
    {shown && <Detail a={shown} onClose={() => setShown(null)} />}
  </>;
}

function Detail({ a, onClose }: { a: AlertRow; onClose: () => void }) {
  const save = useKeep(), [text, setText] = useState(''), [tried, setTried] = useState(false), short = text.trim().length < 3, title = ALERT_KIND[a.kind]?.label ?? 'Alerta';
  const info = <>
    <p className="text-sm text-ink-900">{a.detail}</p>
    <dl className="grid grid-cols-2 gap-3"><Fact label="Camión">{fullName(a)}</Fact><Fact label="Fecha">{dateTime(a.createdAt)}</Fact><Fact label="Proveedor">{a.providerName}</Fact>
      <Fact label="Viaje">{a.tripId ? <Link className="font-semibold text-brand-700 underline" to={`/viajes/${a.tripId}`}>{a.tripCode ?? 'Ver viaje'}</Link> : null}</Fact></dl>
  </>;
  if (a.resolvedAt) return (
    <Dialog title={title} onClose={onClose}><DialogBody>{info}<dl className="space-y-3 border-t border-ink-200 pt-3"><Fact label="Resolución">{a.resolution}</Fact><Fact label="Resuelta por">{`${a.resolvedByName ?? NO_DATA}, ${dateTime(a.resolvedAt)}`}</Fact></dl></DialogBody></Dialog>
  );
  return (
    <FormDialog title={title} submit="Resolver alerta" onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (short) return false;
      await save({ method: 'post', path: `/alerts/${a.id}/resolve`, body: { resolution: text.trim() }, label: `Resolver ${title.toLowerCase()}${a.plate ? ` ${a.plate}` : ''}` }, 'Alerta resuelta', '/alerts', '/activity', 'chat', 'dashboard');
    }}>{info}<Field label="Resolución" required error={tried && short ? 'Falta la resolución.' : null}><Textarea autoFocus value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} /></Field></FormDialog>
  );
}
