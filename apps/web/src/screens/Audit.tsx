import { useState } from 'react';
import { Link } from 'react-router';
import { actionLabel, fieldLabel, readableChanges, showValue } from '../lib/diff.ts';
import { dateTime, timeS } from '../lib/format.ts';
import { readable } from '../lib/labels.ts';
import { paramShow } from '../lib/params.ts';
import { usePaged } from '../lib/queries.ts';
import type { AuditRow } from '../lib/types.ts';
import { Empty, Fact, NoData, Page, Select, Val } from '../ui/kit.tsx';
import { Changes, Dialog, DialogBody } from '../ui/dialog.tsx';
import { DataTable, type Column } from '../ui/table.tsx';

const ENTITY: Record<string, string> = {
  trips: 'Viaje', stops: 'Parada', settlements: 'Pago', alerts: 'Alerta', settings: 'Parámetros', users: 'Usuario', providers: 'Proveedor', trucks: 'Camión', drivers: 'Conductor', places: 'Lugar', routes: 'Ruta', tariffs: 'Tarifa', devices: 'Rastreador',
};
const NAMES = ['code', 'plate', 'legalName', 'fullName', 'name', 'username', 'imei'];
function nameOf(r: AuditRow): string | null {
  for (const v of [r.after, r.before]) if (v && typeof v === 'object') for (const k of NAMES) { const x = (v as Record<string, unknown>)[k]; if (typeof x === 'string') return x; }
  return null;
}
const LINK: Record<string, string> = { trips: '/viajes/', settlements: '/pagos/' };
const target = (r: AuditRow) => (LINK[r.entity] && r.entityId ? <Link to={LINK[r.entity] + r.entityId} className="font-semibold text-brand-700 hover:underline">Abrir</Link> : <Val>{nameOf(r) ?? r.entityId}</Val>);
const labelOf = (r: AuditRow, key: string) => (r.entity === 'settings' ? paramShow(r.entityId, key, null).label : fieldLabel(key));
const valueOf = (r: AuditRow, key: string, v: unknown) => (r.entity === 'settings' ? paramShow(r.entityId, key, v).value : showValue(v, key, r.after));
const COLUMNS: Column<AuditRow>[] = [
  { key: 'at', head: 'Fecha', w: '138px', cell: (r) => <span className="tabular-nums" title={timeS(r.at)}>{dateTime(r.at)}</span> },
  { key: 'u', head: 'Usuario', w: 'minmax(140px,1fr)', cell: (r) => (r.userName ? <b className="font-semibold">{r.userName}</b> : <span className="text-ink-500">{r.userId ? <NoData /> : 'Sistema'}</span>) },
  { key: 'a', head: 'Qué hizo', w: 'minmax(150px,1fr)', cell: (r) => actionLabel(r.action) },
  { key: 'e', head: 'Sobre', w: '110px', cell: (r) => ENTITY[r.entity] ?? readable(r.entity) },
  { key: 'n', head: 'Cuál', w: 'minmax(130px,1fr)', cell: target },
  { key: 'c', head: 'Cambios', w: 'minmax(180px,1.8fr)', cell: (r) => <span className="text-ink-600">{[...new Set(readableChanges(r.before, r.after).map((c) => labelOf(r, c.key)))].join(', ') || 'Ninguno'}</span> },
];
export function Audit() {
  const [entity, setEntity] = useState(''), [open, setOpen] = useState<AuditRow | null>(null);
  const { rows, ...list } = usePaged<AuditRow>('/audit', { entity }), changes = open ? readableChanges(open.before, open.after) : [];
  const columns: Column<AuditRow>[] = [...COLUMNS, { key: 'o', head: 'Ver', w: '64px', right: true, cell: (r) => <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setOpen(r)}>Detalle</button> }];
  return (
    <Page title="Auditoría" right={<Select className="w-52" aria-label="Registro" placeholder="Todos" value={entity} onChange={(e) => setEntity(e.target.value)} options={Object.entries(ENTITY).map(([value, label]) => ({ value, label }))} />}>
      <DataTable label="Auditoría" rows={rows} columns={columns} rowKey={(r) => String(r.id)} onRow={setOpen} {...list} empty={<Empty title="Sin movimientos" />} />
      {open && <Dialog title={actionLabel(open.action)} size="md" onClose={() => setOpen(null)}><DialogBody>
        <dl className="grid grid-cols-2 gap-3"><Fact label="Fecha">{dateTime(open.at)}</Fact><Fact label="Usuario">{open.userName ?? (open.userId ? null : 'Sistema')}</Fact><Fact label="Sobre">{ENTITY[open.entity] ?? readable(open.entity)}</Fact><Fact label="Dirección IP">{open.ip}</Fact></dl>
        {changes.length ? <Changes items={changes.map((c) => ({ label: labelOf(open, c.key), to: valueOf(open, c.key, c.to), ...(c.had ? { from: valueOf(open, c.key, c.from) } : {}) }))} /> : <p className="text-ink-500">Sin cambios</p>}
      </DialogBody></Dialog>}
    </Page>
  );
}
