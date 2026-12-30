import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Ban, Check, Download, Flag, KeyRound, Layers, Monitor, Pencil, Plus, ScrollText, Smartphone, UserRound, Wifi, type LucideIcon } from 'lucide-react';
import { byDay } from '../lib/activity.ts';
import { changesOf, device, ENTITY, mood, sentence, summary, targetName, type Mood, type Names } from '../lib/audit.ts';
import { ago, dateTime, duration, time } from '../lib/format.ts';
import { readable, ROLE, type Tone } from '../lib/labels.ts';
import { useCatalog, useOptions, usePaged } from '../lib/queries.ts';
import type { AccessRow, AuditRow } from '../lib/types.ts';
import { Button, cx, Empty, ErrorState, Fact, Loading, Page, Segmented, StateBadge, useNow, Val } from '../ui/kit.tsx';
import { Changes, Dialog, DialogBody } from '../ui/dialog.tsx';
import { FilterBar, Pick, PickPeriod, useFilters, type Filters } from '../ui/FilterBar.tsx';
import { Leave, useAppear } from '../ui/motion.tsx';
import { RoleIcon } from '../ui/RoleIcon.tsx';
import { DataTable, type Column } from '../ui/table.tsx';

const STATE: Record<AccessRow['state'], { label: string; tone: Tone }> = { EN_LINEA: { label: 'En línea', tone: 'green' }, ABIERTA: { label: 'Ausente', tone: 'slate' }, CERRADA: { label: 'Salió', tone: 'slate' }, FALLIDO: { label: 'Contraseña incorrecta', tone: 'red' }, BLOQUEADO: { label: 'Bloqueado 15 min', tone: 'red' } };
const KINDS = [{ value: 'EN_LINEA', label: 'En línea' }, { value: 'ENTRADA', label: 'Entradas' }, { value: 'FALLIDO', label: 'Intentos fallidos' }];

export function Audit() {
  const f = useFilters('todo'), [params] = useSearchParams(), access = params.get('ver') === 'conexiones', users = useOptions(useCatalog('users').data, (u) => u.fullName);
  return (
    <Page title="Auditoría" right={<Segmented label="Mostrar" value={access ? 'conexiones' : 'cambios'} onChange={(v) => f.set({ ver: v === 'cambios' ? '' : v, estado: '' })} options={[{ value: 'cambios', label: 'Movimientos' }, { value: 'conexiones', label: 'Conexiones' }]} />}>
      <Online onUser={(id) => f.set({ usuario: id })} />
      <FilterBar f={f} placeholder={access ? 'Usuario, proveedor o IP' : 'Usuario, chapa, nombre o valor'}>
        <Pick label="Usuario" all="Todos los usuarios" icon={UserRound} value={f.values.userId} options={users} onChange={(v) => f.set({ usuario: v })} />
        {access ? <Pick label="Estado" all="Todas" icon={Wifi} value={f.values.status} options={KINDS} onChange={(v) => f.set({ estado: v })} />
          : <Pick label="Registro" all="Todos los registros" icon={Layers} value={f.values.status} options={Object.entries(ENTITY).map(([value, label]) => ({ value, label }))} onChange={(v) => f.set({ estado: v })} />}
        <PickPeriod f={f} initial="todo" />
      </FilterBar>
      {access ? <Access f={f} /> : <Moves f={f} />}
    </Page>
  );
}

/** Quién está usando el sistema ahora. Con varios equipos, una sola vez. */
function Online({ onUser }: { onUser: (id: string) => void }) {
  const { rows } = usePaged<AccessRow>('/access', { kind: 'EN_LINEA' }, { refetchMs: 15_000 }), box = useRef<HTMLUListElement>(null);
  const people = useMemo(() => { const m = new Map<string, { r: AccessRow; n: number }>(); for (const r of rows ?? []) { const had = m.get(r.userId!); if (had) had.n++; else m.set(r.userId!, { r, n: 1 }); } return [...m.values()]; }, [rows]);
  useAppear(box, { from: { y: 10, scale: 0.94 } });
  if (!people.length) return null;
  return (
    <section aria-label="En línea" className="flex shrink-0 flex-wrap items-center gap-2"><h2 className="mr-1 text-meta font-semibold text-ink-600">En línea</h2>
      <ul ref={box} className="contents">{people.map(({ r, n }) => <li key={r.userId}><button type="button" onClick={() => onUser(r.userId!)} data-tip={[r.userRole && ROLE[r.userRole], device(r.userAgent).name].filter(Boolean).join(' · ')} className="panel flex h-10 items-center gap-2 !rounded-full pl-1.5 pr-4 text-body transition-colors hover:text-brand-700"><RoleIcon role={r.userRole} live /><b className="font-semibold">{r.userName}</b>{n > 1 && <span className="text-meta text-ink-500">{n} equipos</span>}</button></li>)}</ul>
    </section>
  );
}

const MOOD: Record<Mood, { icon: LucideIcon; cls: string }> = {
  add: { icon: Plus, cls: 'bg-brand-600 text-white' }, edit: { icon: Pencil, cls: 'bg-brand-50 text-brand-700' }, ok: { icon: Check, cls: 'bg-emerald-50 text-emerald-800' }, bad: { icon: Ban, cls: 'bg-red-50 text-red-700' },
  file: { icon: Download, cls: 'bg-ink-100 text-ink-600' }, go: { icon: Flag, cls: 'bg-brand-50 text-brand-700' }, key: { icon: KeyRound, cls: 'bg-ink-100 text-ink-600' },
};
function Moves({ f }: { f: Filters }) {
  const { q, status, userId, from, to } = f.values, [open, setOpen] = useState<AuditRow | null>(null), now = useNow(60_000), box = useRef<HTMLDivElement>(null);
  const { rows, pages, error, retry, hasMore, loadMore, loadingMore } = usePaged<AuditRow>('/audit', { q, entity: status, userId, from, to }, { refetchMs: 20_000 });
  const names = useMemo<Names>(() => Object.assign({}, ...(pages ?? []).map((p) => (p as unknown as { names?: Names }).names)) as Names, [pages]);
  useAppear(box, { select: 'li', from: { x: -14 }, each: 0.03 });
  return <>
    <Leave className="panel min-h-0 flex-1 overflow-y-auto px-6 py-4 angosto:px-3">
      {!rows ? (error ? <ErrorState error={error} retry={retry} /> : <Loading flush />) : !rows.length ? <Empty icon={<ScrollText size={20} />} title={f.count ? 'Nada coincide' : 'Sin movimientos'} /> : (
        <div ref={box}>
          {byDay(rows, (r) => r.at, now).map((g) => (
            <section key={g.day} className="pb-3"><h2 className="sticky -top-4 z-10 -mx-1 bg-white px-1 py-2 text-meta font-semibold text-ink-600">{g.day}</h2>
              <ol className="relative before:absolute before:bottom-6 before:left-[72px] before:top-6 before:w-px before:bg-ink-200 angosto:before:left-[60px]">{g.rows.map((r) => <Move key={r.id} r={r} names={names} onOpen={() => setOpen(r)} />)}</ol></section>
          ))}
          {hasMore && <Button className="mx-auto !flex" busy={loadingMore} onClick={() => { void loadMore(); }}>Ver más</Button>}
          {error && <ErrorState compact error={error} retry={retry} />}
        </div>
      )}
    </Leave>
    {open && <Detail r={open} names={names} onClose={() => setOpen(null)} />}
  </>;
}
function Move({ r, names, onOpen }: { r: AuditRow; names: Names; onOpen: () => void }) {
  const m = MOOD[mood(r.action)], what = summary(r, changesOf(r, names));
  return (
    <li><button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-xl py-1.5 pr-3 text-left transition-colors hover:bg-tint">
      <time dateTime={r.at} title={dateTime(r.at)} className="w-11 shrink-0 text-right text-meta tabular-nums text-ink-500 angosto:w-9">{time(r.at)}</time>
      <span aria-hidden className={cx('relative z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-full ring-4 ring-white', m.cls)}><m.icon size={16} /></span>
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_190px] items-center gap-x-4 angosto:block">
        <span className="block truncate text-sm text-ink-700">{sentence(r)} <b className="font-semibold text-ink-900">{targetName(r, names)}</b></span>
        <span title={what} className="block truncate text-body text-ink-600 angosto:text-meta">{what}</span>
        <span className="flex min-w-0 items-center gap-2 text-meta text-ink-600 angosto:mt-0.5"><span className="angosto:hidden"><RoleIcon role={r.userId ? r.userRole : 'ADMIN'} /></span><span className="truncate">{r.userName ?? 'Sistema'}</span></span>
      </span>
    </button></li>
  );
}
const LINK: Record<string, string> = { trips: '/viajes/', settlements: '/pagos/' };
function Detail({ r, names, onClose }: { r: AuditRow; names: Names; onClose: () => void }) {
  const changes = changesOf(r, names), link = LINK[r.entity] && r.entityId ? LINK[r.entity] + r.entityId : null;
  return (
    <Dialog title={sentence(r)} size="md" onClose={onClose} banner={<p className="mt-2 text-sm text-white/85">{[targetName(r, names), dateTime(r.at)].filter(Boolean).join(' · ')}</p>}><DialogBody>
      <dl className="grid grid-cols-3 gap-3 pt-1 max-md:grid-cols-2"><Fact label="Usuario">{r.userName ?? 'Sistema'}</Fact><Fact label="Registro">{ENTITY[r.entity] ?? readable(r.entity)}</Fact><Fact label="Dirección IP">{r.ip}</Fact></dl>
      {changes.length > 0 && <Changes items={changes} />}
      {link && <Link to={link} className="inline-block pb-2 font-semibold text-brand-700 hover:underline">Abrir {ENTITY[r.entity]!.toLowerCase()}</Link>}
    </DialogBody></Dialog>
  );
}

function Access({ f }: { f: Filters }) {
  const { q, status, userId, from, to } = f.values, now = useNow(15_000), { rows, pages: _, ...list } = usePaged<AccessRow>('/access', { q, kind: status, userId, from, to }, { refetchMs: 15_000 });
  const columns: Column<AccessRow>[] = [
    { key: 'u', head: 'Usuario', w: 'minmax(210px,1.5fr)', cell: (r) => <span className="flex items-center gap-3"><RoleIcon role={r.userRole} live={r.state === 'EN_LINEA'} /><span className="min-w-0"><b className="block truncate font-semibold text-ink-900">{r.userName ?? 'Usuario inexistente'}</b>{r.userRole && <span className="block truncate text-meta text-ink-500">{r.providerName ?? ROLE[r.userRole]}</span>}</span></span> },
    { key: 's', head: 'Estado', w: 'minmax(168px,1fr)', cell: (r) => <StateBadge meta={STATE[r.state]} live={r.state === 'EN_LINEA'} /> },
    { key: 'd', head: 'Equipo', w: 'minmax(168px,1fr)', cell: (r) => { const d = device(r.userAgent), Icon = d.mobile ? Smartphone : Monitor; return <span className="flex items-center gap-2" title={r.userAgent ?? ''}><Icon size={15} aria-hidden className="shrink-0 text-ink-500" /><span className="truncate">{d.name}</span></span>; } },
    { key: 'i', head: 'Dirección IP', w: '128px', cell: (r) => <Val>{r.ip}</Val> },
    { key: 'a', head: 'Entró', w: '136px', cell: (r) => <time dateTime={r.at} className="tabular-nums">{dateTime(r.at)}</time> },
    { key: 'l', head: 'Última vez', w: '136px', cell: (r) => (r.state === 'EN_LINEA' ? 'Ahora' : <Val>{r.leftAt ? dateTime(r.leftAt) : r.lastSeenAt ? ago(r.lastSeenAt, now) : null}</Val>) },
    { key: 't', head: 'Tiempo', w: '92px', right: true, cell: (r) => { const end = r.state === 'EN_LINEA' ? now : Date.parse(r.leftAt ?? r.lastSeenAt ?? ''); return <Val>{end ? duration(Math.max(60, (end - Date.parse(r.at)) / 1000)) : null}</Val>; } },
  ];
  return <DataTable label="Conexiones" rows={rows} columns={columns} rowKey={(r) => r.id} rowHeight={58} {...list} empty={<Empty icon={<Wifi size={20} />} title={f.count ? 'Nada coincide' : 'Sin conexiones'} />} />;
}
