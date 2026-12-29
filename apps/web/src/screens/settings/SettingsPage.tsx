import { useLayoutEffect, useMemo, useRef, type ComponentType } from 'react';
import { Navigate, NavLink, useParams } from 'react-router';
import { Bell, Building2, Database, Factory, IdCard, MapPin, PackageCheck, PackageOpen, Route as RouteIcon, SatelliteDish, Server as ServerIcon, SlidersHorizontal, Smartphone, Tag, Truck as TruckIcon, Users, Warehouse, type LucideIcon } from 'lucide-react';
import type { FieldDef } from '../../lib/form.ts';
import { ago, km, meters } from '../../lib/format.ts';
import { options, PLACE_KIND, ROLE } from '../../lib/labels.ts';
import type { Action } from '../../lib/perms.ts';
import { useCatalog, useOptions } from '../../lib/queries.ts';
import { useMe } from '../../lib/session.tsx';
import type { DeviceRow, Driver, PlaceRow, Provider, RouteRow, UserRow } from '../../lib/types.ts';
import { ChatAvatar } from '../../chat/ChatAvatar.tsx';
import { cx, NoData, Page, useNow, Val } from '../../ui/kit.tsx';
import { useMarker } from '../../ui/motion.tsx';
import { RoleIcon } from '../../ui/RoleIcon.tsx';
import type { Column } from '../../ui/table.tsx';
import { activeColumn, CatalogScreen, Mark, Slide, Who } from './Catalog.tsx';
import { AppRelease } from './AppRelease.tsx';
import { DataTools } from './Data.tsx';
import { Notifications } from './Notifications.tsx';
import { Params } from './Params.tsx';
import { Server } from './Server.tsx';
import { Tariffs } from './Tariffs.tsx';
import { Trucks } from './Trucks.tsx';

const activeField: FieldDef = { key: 'active', label: 'Activo', type: 'bool', only: 'edit' };
const inactive = (r: { active: boolean }) => !r.active;

function Providers() {
  const columns: Column<Provider>[] = [
    { key: 'n', head: 'Proveedor', w: 'minmax(230px,1.7fr)', cell: (p) => <Who icon={<ChatAvatar small className="!h-9 !w-9 !rounded-xl" />} name={p.legalName} note={`RUC ${p.ruc}`} /> }, { key: 'c', head: 'Contacto', w: 'minmax(120px,1fr)', cell: (p) => <Val>{p.contact}</Val> },
    { key: 'p', head: 'Teléfono', w: '128px', cell: (p) => <Val>{p.phone}</Val> }, { key: 't', head: 'Condiciones de pago', w: 'minmax(140px,1fr)', cell: (p) => <Val>{p.paymentTerms}</Val> }, activeColumn(),
  ];
  return <CatalogScreen<Provider> name="providers" icon={Building2} title="Proveedores" one="proveedor" columns={columns} nameOf={(p) => p.legalName} search={(p) => [p.legalName, p.ruc, p.contact]} dim={inactive} fields={[
    { key: 'legalName', label: 'Razón social', type: 'text', required: true, wide: true }, { key: 'ruc', label: 'RUC', type: 'text', required: true, max: 20 }, { key: 'contact', label: 'Contacto', type: 'text' }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, { key: 'email', label: 'Correo', type: 'email' },
    { key: 'paymentTerms', label: 'Condiciones de pago', type: 'text', wide: true, max: 500 }, { key: 'notes', label: 'Notas', type: 'textarea' }, activeField]} />;
}

function Drivers() {
  const me = useMe(), providers = useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName), users = useCatalog('users', me.can('users.view')).data;
  const accounts = useOptions(users?.filter((u) => u.role === 'CONDUCTOR'), (u) => `${u.fullName} (${u.username})`);
  const columns: Column<Driver & { username?: string | null }>[] = [
    { key: 'n', head: 'Conductor', w: 'minmax(200px,1.4fr)', cell: (d) => <Who icon={<Mark icon={IdCard} />} name={d.fullName} /> }, { key: 'p', head: 'Proveedor', w: 'minmax(170px,1.4fr)', cell: (d) => <Val>{d.providerName}</Val> }, { key: 't', head: 'Teléfono', w: '136px', cell: (d) => <Val>{d.phone}</Val> },
    { key: 'u', head: 'Usuario de la app', w: 'minmax(130px,1fr)', cell: (d) => (d.userId ? d.username ?? 'Sí' : <span className="text-amber-800">Sin usuario</span>) }, activeColumn(),
  ];
  return <CatalogScreen<Driver & { username?: string | null }> name="drivers" icon={IdCard} title="Conductores" one="conductor" columns={columns} nameOf={(d) => d.fullName} search={(d) => [d.fullName, d.providerName, d.phone]} dim={inactive} fields={[
    { key: 'fullName', label: 'Nombre completo', type: 'text', required: true, wide: true }, { key: 'providerId', label: 'Proveedor', type: 'select', required: true, options: providers }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 },
    { key: 'userId', label: 'Usuario de la app', type: 'select', options: accounts, none: 'Sin usuario' }, activeField]} />;
}

const PLACE_ICON: Record<PlaceRow['kind'], LucideIcon> = { CENTRAL: Warehouse, DEPOSITO: Warehouse, SUCURSAL: Building2, CLIENTE: Factory, CARGA: PackageOpen, DESCARGA: PackageCheck, POI: MapPin };
function Places() {
  const columns: Column<PlaceRow>[] = [
    { key: 'n', head: 'Lugar', w: 'minmax(230px,1.5fr)', cell: (p) => <Who icon={p.kind === 'CENTRAL' ? <ChatAvatar office small className="!h-9 !w-9 !rounded-xl" /> : <Mark icon={PLACE_ICON[p.kind]} />} name={p.name} note={PLACE_KIND[p.kind]} /> }, { key: 'a', head: 'Dirección', w: 'minmax(180px,1.6fr)', cell: (p) => <Val>{p.address}</Val> },
    { key: 'r', head: 'Radio', w: '86px', right: true, cell: (p) => meters(p.radiusM) }, activeColumn(),
  ];
  return <CatalogScreen<PlaceRow> name="places" icon={MapPin} title="Lugares" one="lugar" columns={columns} nameOf={(p) => p.name} search={(p) => [p.name, p.address, PLACE_KIND[p.kind]]} dim={inactive} fields={[
    { key: 'name', label: 'Nombre', type: 'text', required: true }, { key: 'kind', label: 'Tipo', type: 'select', required: true, options: options(PLACE_KIND) }, { key: 'point', label: 'Ubicación', type: 'point', required: true, tip: 'Tocá el mapa o pegá las coordenadas' },
    { key: 'radiusM', label: 'Radio (metros)', type: 'integer', required: true, initial: '150', check: (v) => (Number(v.replace('.', '')) >= 20 && Number(v.replace('.', '')) <= 5000 ? null : 'Entre 20 y 5.000.') }, { key: 'address', label: 'Dirección', type: 'text', max: 300 }, activeField]} />;
}

function RoutesSection() {
  const places = useCatalog('places').data, list = useOptions(places?.filter((p) => p.active), (p) => p.name);
  const names = useMemo(() => new Map(places?.map((p) => [p.id, p.name])), [places]);
  const columns: Column<RouteRow>[] = [
    { key: 'n', head: 'Ruta', w: 'minmax(180px,1.4fr)', cell: (r) => <Who icon={<Mark icon={RouteIcon} />} name={r.name} /> }, { key: 'o', head: 'Origen', w: 'minmax(150px,1fr)', cell: (r) => <Val>{names.get(r.originPlaceId)}</Val> }, { key: 'd', head: 'Destino', w: 'minmax(150px,1fr)', cell: (r) => <Val>{names.get(r.destinationPlaceId)}</Val> },
    { key: 'k', head: 'Distancia', w: '110px', right: true, cell: (r) => <Val>{km(r.plannedM)}</Val> }, activeColumn(),
  ];
  return <CatalogScreen<RouteRow> name="routes" icon={RouteIcon} title="Rutas" one="ruta" feminine columns={columns} nameOf={(r) => r.name} search={(r) => [r.name, names.get(r.originPlaceId), names.get(r.destinationPlaceId)]} dim={inactive} fields={[
    { key: 'name', label: 'Nombre', type: 'text', required: true, wide: true }, { key: 'originPlaceId', label: 'Origen', type: 'select', required: true, options: list }, { key: 'destinationPlaceId', label: 'Destino', type: 'select', required: true, options: list }, { ...activeField, label: 'Activa' }]} />;
}

function UsersSection() {
  const providers = useOptions(useCatalog('providers').data?.filter((p) => p.active), (p) => p.legalName), names = new Map(providers.map((p) => [p.value, p.label]));
  const password = (v: string) => (v.length >= 10 ? null : 'Mínimo 10 caracteres.');
  const columns: Column<UserRow>[] = [
    { key: 'n', head: 'Usuario', w: 'minmax(220px,1.5fr)', cell: (u) => <Who icon={<RoleIcon role={u.role} />} name={u.fullName} note={u.username} /> }, { key: 'r', head: 'Rol', w: 'minmax(132px,1fr)', cell: (u) => (u.role === 'PROVEEDOR' ? `Proveedor · ${names.get(u.providerId ?? '') ?? ''}` : ROLE[u.role]) }, activeColumn(),
  ];
  return <CatalogScreen<UserRow> name="users" icon={Users} title="Usuarios" one="usuario" columns={columns} nameOf={(u) => u.fullName} search={(u) => [u.fullName, u.username, ROLE[u.role]]} dim={inactive} fields={[
    { key: 'fullName', label: 'Nombre completo', type: 'text', required: true, wide: true }, { key: 'username', label: 'Usuario', type: 'text', required: true, only: 'create', max: 40, tip: 'Después no se cambia' }, { key: 'role', label: 'Rol', type: 'select', required: true, options: options(ROLE) },
    { key: 'providerId', label: 'Proveedor', type: 'select', options: providers, none: 'Ninguno', tip: 'Solo con el rol Proveedor. Sus choferes comparten este usuario' },
    { key: 'password', label: 'Contraseña', type: 'password', required: true, only: 'create', check: password, tip: 'Mínimo 10 caracteres' }, { key: 'password', label: 'Nueva contraseña', type: 'password', only: 'edit', check: password, tip: 'Vacía: no cambia. Al cambiarla se cierran sus sesiones' }, activeField]} />;
}

function Devices() {
  const now = useNow(30_000), trucks = useCatalog('trucks').data, list = useOptions(trucks, (t) => t.plate), plates = useMemo(() => new Map(trucks?.map((t) => [t.id, t.plate])), [trucks]);
  const columns: Column<DeviceRow>[] = [
    { key: 'i', head: 'IMEI', w: '210px', cell: (d) => <Who icon={<Mark icon={SatelliteDish} />} name={d.imei} /> }, { key: 't', head: 'Camión', w: '110px', cell: (d) => (d.truckId ? plates.get(d.truckId) ?? <NoData /> : <span className="text-amber-800">Sin camión</span>) }, { key: 'm', head: 'Modelo', w: 'minmax(120px,1fr)', cell: (d) => <Val>{d.model}</Val> },
    { key: 's', head: 'Chip (ICCID)', w: 'minmax(170px,1fr)', cell: (d) => <Val>{d.simIccid}</Val> }, { key: 'c', head: 'Último contacto', w: '142px', cell: (d) => <Val>{ago(d.lastContact, now)}</Val> }, activeColumn(),
  ];
  return <CatalogScreen<DeviceRow> name="devices" icon={SatelliteDish} title="Rastreadores" one="rastreador" columns={columns} nameOf={(d) => d.imei} search={(d) => [d.imei, d.model, d.truckId ? plates.get(d.truckId) : null]} dim={inactive} empty="Sin rastreadores" fields={[
    { key: 'imei', label: 'IMEI', type: 'text', required: true, max: 16, check: (v) => (/^\d{14,16}$/.test(v) ? null : 'Son 15 números.') }, { key: 'truckId', label: 'Camión', type: 'select', options: list, none: 'Sin camión' }, { key: 'model', label: 'Modelo', type: 'text', max: 80 }, { key: 'simIccid', label: 'Chip (ICCID)', type: 'text', max: 24 }, activeField]} />;
}

const SECTIONS: { id: string; label: string; need: Action; icon: typeof Tag; view: ComponentType }[] = [
  { id: 'proveedores', label: 'Proveedores', need: 'catalog.view', icon: Building2, view: Providers }, { id: 'camiones', label: 'Camiones', need: 'catalog.view', icon: TruckIcon, view: Trucks }, { id: 'conductores', label: 'Conductores', need: 'catalog.view', icon: IdCard, view: Drivers },
  { id: 'lugares', label: 'Lugares', need: 'catalog.view', icon: MapPin, view: Places }, { id: 'rutas', label: 'Rutas', need: 'catalog.view', icon: RouteIcon, view: RoutesSection }, { id: 'tarifas', label: 'Tarifas', need: 'catalog.view', icon: Tag, view: Tariffs },
  { id: 'usuarios', label: 'Usuarios', need: 'users.view', icon: Users, view: UsersSection }, { id: 'rastreadores', label: 'Rastreadores', need: 'devices.view', icon: SatelliteDish, view: Devices }, { id: 'parametros', label: 'Parámetros', need: 'params.view', icon: SlidersHorizontal, view: Params },
  { id: 'notificaciones', label: 'Notificaciones', need: 'catalog.view', icon: Bell, view: Notifications }, { id: 'app', label: 'App', need: 'app.publish', icon: Smartphone, view: AppRelease }, { id: 'servidor', label: 'Servidor', need: 'server.manage', icon: ServerIcon, view: Server },
  { id: 'datos', label: 'Datos', need: 'data.reset', icon: Database, view: DataTools },
];
export function SettingsPage() {
  const me = useMe(), { section } = useParams(), allowed = SECTIONS.filter((s) => me.can(s.need)), current = allowed.find((s) => s.id === section);
  if (!current) return <Navigate to={`/ajustes/${allowed[0]?.id ?? ''}`} replace />;
  return <Settings key="ajustes" allowed={allowed} current={current} />;
}
function Settings({ allowed, current }: { allowed: typeof SECTIONS; current: (typeof SECTIONS)[number] }) {
  const box = useRef<HTMLElement>(null), mark = useRef<HTMLSpanElement>(null), at = allowed.indexOf(current), before = useRef(at), View = current.view, from = Math.sign(at - before.current);
  useMarker(box, mark, current.id);
  useLayoutEffect(() => { before.current = at; }, [at]);
  // En el teléfono la lista va en una fila: la sección elegida queda a la vista.
  useLayoutEffect(() => { const b = box.current, on = b?.querySelector<HTMLElement>('[aria-current="page"]'); if (b && on) b.scrollTo({ left: on.offsetLeft - (b.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' }); }, [at]);
  return (
    <Page title="Ajustes">
      <div className="flex min-h-0 flex-1 gap-6 max-lg:flex-col max-lg:gap-3">
        <nav ref={box} aria-label="Ajustes" className="panel relative flex shrink-0 self-start gap-0.5 p-1.5 max-lg:flex-wrap max-md:w-full max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none] lg:w-48 lg:flex-col"><span ref={mark} aria-hidden className="invisible absolute left-0 top-0 rounded-xl bg-brand-600 shadow-pill" />{allowed.map(({ id, label, icon: Icon }) => (
          <NavLink key={id} to={`/ajustes/${id}`} className={({ isActive }) => cx('group relative flex min-h-10 shrink-0 items-center gap-3 whitespace-nowrap rounded-xl px-3 text-body font-semibold transition-colors duration-200', isActive ? 'text-white' : 'text-ink-600 hover:text-brand-700')}><Icon size={17} aria-hidden className="transition-transform duration-200 group-hover:scale-110" />{label}</NavLink>
        ))}</nav>
        <Slide key={current.id} label={current.label} from={from}><View /></Slide>
      </div>
    </Page>
  );
}
