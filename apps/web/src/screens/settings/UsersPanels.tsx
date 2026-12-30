// Usuarios: de un lado los de ALAS, del otro los de cada proveedor.
import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, ShieldCheck, Trash2, UserRound, type LucideIcon } from 'lucide-react';
import { api } from '../../lib/session.tsx';
import type { FieldDef } from '../../lib/form.ts';
import { ROLE, ROLE_NOTE } from '../../lib/labels.ts';
import { refresh, useCatalog, useOptions } from '../../lib/queries.ts';
import { useMe } from '../../lib/session.tsx';
import type { UserRow } from '../../lib/types.ts';
import { membersOf, TEAM, type Team } from '../../lib/users.ts';
import { Pick } from '../../ui/FilterBar.tsx';
import { Confirm } from '../../ui/dialog.tsx';
import { Badge, Button, cx, Empty, ErrorState, IconButton, Loading } from '../../ui/kit.tsx';
import { useAppear } from '../../ui/motion.tsx';
import { RoleGlyph, RoleIcon } from '../../ui/RoleIcon.tsx';
import type { Option } from '../../ui/Select.tsx';
import { toast } from '../../ui/toast.tsx';
import { activeField } from './fields.ts';
import { CatalogForm, FindBox, SectionHead } from './Catalog.tsx';

const PANEL: Record<Team, { title: string; icon: LucideIcon }> = { ALAS: { title: 'ALAS', icon: ShieldCheck }, PROVEEDORES: { title: 'Proveedores', icon: Building2 } };
const password = (v: string) => (v.length >= 10 ? null : 'Mínimo 10 caracteres.');
const rolesOf = (team: Team): Option[] => TEAM[team].map((r) => ({ value: r, label: ROLE[r], note: ROLE_NOTE[r], icon: <RoleGlyph role={r} />, old: r === 'FINANZAS' }));
/** `linked`: el conductor ya tiene su ficha; de empresa se lo cambia desde Proveedores, que también lo saca del camión. */
const fieldsOf = (team: Team, providers: Option[], providerId: string, linked: boolean): FieldDef[] => [
  { key: 'role', label: 'Rol', type: 'select', required: true, options: rolesOf(team), ...(team === 'PROVEEDORES' ? { initial: 'PROVEEDOR' } : {}) },
  ...(team === 'PROVEEDORES' ? [{ key: 'providerId', label: 'Proveedor', type: 'select', required: true, when: (v) => v['role'] === 'PROVEEDOR' || (v['role'] === 'CONDUCTOR' && !linked), options: providers, tip: 'Ve solo lo de esta empresa', initial: providerId } satisfies FieldDef] : []),
  { key: 'fullName', label: 'Nombre completo', type: 'text', required: true, wide: true }, { key: 'username', label: 'Usuario', type: 'text', required: true, only: 'create', max: 40, tip: 'Después no se cambia' },
  { key: 'password', label: 'Contraseña', type: 'password', required: true, only: 'create', check: password, tip: 'Mínimo 10 caracteres' }, { key: 'password', label: 'Nueva contraseña', type: 'password', only: 'edit', check: password, tip: 'Vacía: no cambia. Al cambiarla se cierran sus sesiones' }, activeField,
];

export function UsersPanels() {
  const count = useCatalog('users').data?.length;
  return <>
    <SectionHead title="Usuarios" count={count} />
    <div className="grid min-h-0 flex-1 gap-4 max-xl:auto-rows-max max-xl:overflow-y-auto max-xl:pb-2 xl:grid-cols-2"><Panel team="ALAS" /><Panel team="PROVEEDORES" /></div>
  </>;
}

function Panel({ team }: { team: Team }) {
  const q = useCatalog('users'), all = useCatalog('providers').data, drivers = useCatalog('drivers').data, { title, icon: Icon } = PANEL[team], list = useRef<HTMLUListElement>(null);
  const [find, setFind] = useState(''), [pick, setPick] = useState(''), [editing, setEditing] = useState<UserRow | 'new' | null>(null), [gone, setGone] = useState<UserRow | null>(null), me = useMe();
  const names = useMemo(() => new Map(all?.map((p) => [p.id, p.legalName])), [all]), active = useOptions(all?.filter((p) => p.active), (p) => p.legalName), companies = useOptions(all, (p) => p.legalName);
  const rows = useMemo(() => q.data && membersOf(team, q.data, drivers ?? [], names, find, pick), [q.data, drivers, names, team, find, pick]), total = q.data?.filter((u) => TEAM[team].includes(u.role)).length;
  useAppear(list, { from: { y: 10 }, each: 0.03, during: 600, key: rows !== undefined });
  const add = <Button kind="primary" icon={<Plus size={16} aria-hidden />} aria-label={`Nuevo usuario de ${title}`} disabled={team === 'PROVEEDORES' && !active.length} onClick={() => setEditing('new')}>Usuario</Button>;
  return (
    <section aria-label={`Usuarios de ${title}`} className="card flex min-h-0 min-w-0 flex-col">
      <header className="dialogo-cabeza flex shrink-0 items-center gap-3 rounded-t-[inherit] px-5 pb-3 pt-4 max-md:px-4"><span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-brand-500 to-brand-700 text-white"><Icon size={18} /></span>
        <h3 className="title min-w-0 flex-1 truncate text-[20px]">{title}{total !== undefined && <span className="ml-2 text-body tabular-nums text-ink-500">{total}</span>}</h3>{add}</header>
      <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-1 border-b border-ink-100 px-4 pb-3 max-md:px-3"><div className="min-w-0 flex-1 [&>label]:w-full [&>label]:bg-tint [&>label]:shadow-none"><FindBox label={`Buscar en ${title}`} value={find} onChange={setFind} /></div>
        {team === 'ALAS' ? <Pick label="Rol" all="Todos los roles" icon={UserRound} value={pick} options={rolesOf(team).filter((o) => !o.old || q.data?.some((u) => u.role === o.value))} onChange={setPick} /> : <Pick label="Proveedor" all="Todos los proveedores" icon={Building2} value={pick} options={companies} onChange={setPick} />}</div>
      {!rows ? (q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={5} />) : !rows.length ? <Empty title={total ? 'Nada coincide' : 'Sin usuarios'} icon={<Icon size={20} />} />
        : <ul ref={list} className="min-h-0 flex-1 overflow-y-auto p-2 max-xl:overflow-visible">{rows.map((u) => (
          <li key={u.id} className="flex items-center rounded-xl pr-1 transition-colors hover:bg-tint"><button type="button" aria-label={`Editar ${u.fullName}`} onClick={() => setEditing(u)} className={cx('group flex min-h-15 min-w-0 flex-1 items-center gap-3 rounded-xl py-2 pl-3 pr-2 text-left', !u.active && 'opacity-60')}>
            <RoleIcon role={u.role} /><span className="min-w-0 flex-1"><b className="block truncate font-semibold text-ink-900">{u.fullName}</b><span className="block truncate text-meta text-ink-500">{u.username}{team === 'PROVEEDORES' && ` · ${u.company ?? 'Sin proveedor'}`}</span></span>
            {u.active ? <Badge tone={u.role === 'ADMIN' || u.role === 'PROVEEDOR' ? 'brand' : 'slate'}>{ROLE[u.role]}</Badge> : <Badge>Inactivo</Badge>}<Pencil size={15} aria-hidden className="shrink-0 text-ink-400 transition group-hover:-rotate-12 group-hover:text-brand-700" /></button>
            {u.id === me.id ? <span aria-hidden className="w-9 shrink-0 max-md:w-11" /> : <IconButton label={`Borrar ${u.fullName}`} onClick={() => setGone(u)} className="!text-ink-400 enabled:hover:!bg-red-50 enabled:hover:!text-red-600"><Trash2 size={15} aria-hidden /></IconButton>}</li>))}</ul>}
      {editing && <CatalogForm name="users" icon={editing === 'new' ? <Plus size={19} /> : <Pencil size={18} />} title={editing === 'new' ? (team === 'ALAS' ? 'Nuevo usuario de ALAS' : 'Nuevo usuario de proveedor') : `Editar ${editing.fullName}`} row={editing === 'new' ? null : editing} fields={fieldsOf(team, active, active.some((o) => o.value === pick) ? pick : '', editing !== 'new' && Boolean(drivers?.some((d) => d.userId === editing.id)))} onClose={() => setEditing(null)} />}
      {gone && <DeleteUser user={gone} lastPair={gone.role === 'ADMIN' && gone.active && q.data?.filter((u) => u.role === 'ADMIN' && u.active).length === 2} onClose={() => setGone(null)} />}
    </section>
  );
}

/** `lastPair`: queda un solo administrador, y un pago lo aprueba otro que el que lo crea. */
function DeleteUser({ user, lastPair, onClose }: { user: UserRow; lastPair: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <Confirm title="Borrar usuario" submit="Borrar" danger onClose={onClose}
      changes={[{ label: 'Usuario', to: `${user.fullName} (${user.username})`, strong: true }, { label: 'Acceso', from: user.active ? 'Activo' : 'Inactivo', to: 'Se cierra' }, { label: 'Historial', to: 'Se conserva' }]}
      onConfirm={async () => { await api.remove(`/users/${user.id}`); await refresh(qc, 'catalog'); toast('Usuario borrado'); }}>
      {lastPair && <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-body text-amber-800">Queda un solo Administrador: los pagos necesitan dos.</p>}
      <p className="text-meta text-ink-500">No se puede deshacer.</p>
    </Confirm>
  );
}
