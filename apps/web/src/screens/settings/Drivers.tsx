import { useMemo } from 'react';
import { IdCard } from 'lucide-react';
import { fullName, named } from '../../lib/fleet.ts';
import { useCatalog, useOptions } from '../../lib/queries.ts';
import { useMe } from '../../lib/session.tsx';
import type { Driver } from '../../lib/types.ts';
import { Val } from '../../ui/kit.tsx';
import type { Column } from '../../ui/table.tsx';
import { activeColumn, CatalogScreen, Mark, Who } from './Catalog.tsx';
import { driverFields } from './fields.ts';

type Row = Driver & { username?: string | null };
export function Drivers({ find }: { find: string }) {
  const me = useMe(), providers = useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName), users = useCatalog('users', me.can('users.view')).data, trucks = useCatalog('trucks').data;
  const accounts = useOptions(users?.filter((u) => u.role === 'CONDUCTOR'), (u) => `${u.fullName} (${u.username})`);
  const plates = useMemo(() => new Map(trucks?.flatMap((t) => (t.driverId ? [[t.driverId, fullName(named(t))] as const] : []))), [trucks]);
  const columns: Column<Row>[] = [
    { key: 'n', head: 'Conductor', w: 'minmax(200px,1.4fr)', cell: (d) => <Who icon={<Mark icon={IdCard} />} name={d.fullName} note={d.phone} /> }, { key: 'p', head: 'Proveedor', w: 'minmax(150px,1.3fr)', cell: (d) => <Val>{d.providerName}</Val> },
    { key: 't', head: 'Camión habitual', w: 'minmax(150px,1.2fr)', cell: (d) => plates.get(d.id) ?? <span className="text-ink-500">Ninguno</span> },
    { key: 'u', head: 'Usuario de la app', w: 'minmax(130px,1fr)', cell: (d) => (d.userId ? d.username ?? 'Sí' : <span className="text-amber-800">Sin usuario</span>) }, activeColumn(),
  ];
  return <CatalogScreen<Row> find={find} name="drivers" icon={IdCard} title="Conductores" one="conductor" columns={columns} nameOf={(d) => d.fullName} search={(d) => [d.fullName, d.providerName, d.phone, plates.get(d.id)]} dim={(d) => !d.active} fields={driverFields(providers, accounts)} />;
}
