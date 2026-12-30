import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Eye, EyeOff, Pencil, Plus, Search, X, type LucideIcon } from 'lucide-react';
import { buildBody, fieldsFor, parsePoint, pointText, toValues, validate, type FieldDef } from '../../lib/form.ts';
import { sizeFor } from '../../lib/fleet.ts';
import { finds } from '../../lib/search.ts';
import type { TruckSize } from '../../lib/types.ts';
import { refresh, useCatalog, type CatalogName } from '../../lib/queries.ts';
import { useKeep } from '../../lib/pending.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { Place } from '../../map/types.ts';
import { Button, cx, Empty, Field, IconButton, Input, Select, StateBadge, Switch, Textarea } from '../../ui/kit.tsx';
import { Appear, EASE, glide, reduced, useLeave } from '../../ui/motion.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { SizePicker } from '../../ui/SizePicker.tsx';
import { MapView } from '../../ui/MapView.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { toast } from '../../ui/toast.tsx';

interface Props<T> {
  name: CatalogName; icon: LucideIcon; title: string; /** "proveedor", "ruta": para los títulos. */ one: string; /** Concordancia: nuevo o nueva. */ feminine?: boolean;
  columns: Column<T>[]; fields: FieldDef[]; search: (r: T) => (string | null | undefined)[]; nameOf: (r: T) => string;
  actions?: (r: T) => ReactNode; actionsWidth?: number; dim?: (r: T) => boolean; empty?: string;
  /** Lo buscado, cuando el buscador y los botones los pone otra pantalla. */ find?: string;
}
/** Pantalla de un maestro: buscar, listar, agregar y editar. */
export function CatalogScreen<T extends { id: string }>({ name, icon: Icon, title, one, feminine, columns, fields, search, nameOf, actions, actionsWidth = 0, dim, empty, find }: Props<T>) {
  const me = useMe(), q = useCatalog(name), rows = q.data as unknown as T[] | undefined, canEdit = me.can('catalog.edit');
  const [text, setText] = useState(''), needle = useDeferredValue((find ?? text).trim()), [editing, setEditing] = useState<T | 'new' | null>(null);
  const shown = useMemo(() => (needle ? rows?.filter((r) => finds(needle, ...search(r))) : rows), [rows, needle, search]);
  const add = <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setEditing('new')}>{feminine ? 'Nueva' : 'Nuevo'} {one}</Button>;
  const all: Column<T>[] = canEdit ? [...columns, { key: 'edit', head: '', w: `${44 + actionsWidth}px`, right: true, cell: (r) => <span className="flex items-center justify-end gap-1">{actions?.(r)}<IconButton label={`Editar ${nameOf(r)}`} onClick={() => setEditing(r)} className="group-hover/row:text-brand-700"><Pencil size={15} aria-hidden className="transition-transform duration-200 group-hover/row:-rotate-12 group-hover/row:scale-110" /></IconButton></span> }] : columns;
  return (
    <>
      {find === undefined && <SectionHead title={title} count={rows && (needle ? shown?.length : rows.length)} right={canEdit && add}><FindBox label={`Buscar en ${title.toLowerCase()}`} value={text} onChange={setText} /></SectionHead>}
      <DataTable label={title} rowHeight={60} rows={shown} columns={all} rowKey={(r) => r.id} error={q.error} retry={q.refetch} onRow={canEdit ? setEditing : undefined} {...(dim ? { dim } : {})}
        empty={<Empty icon={<Icon size={20} />} title={rows?.length ? 'Nada coincide' : empty ?? 'Sin datos cargados'}>{!rows?.length && canEdit && find === undefined && add}</Empty>} />
      {editing && <CatalogForm icon={editing === 'new' ? <Plus size={19} /> : <Icon size={19} />} name={name} fields={fields} row={editing === 'new' ? null : editing} title={editing === 'new' ? `${feminine ? 'Nueva' : 'Nuevo'} ${one}` : `Editar ${nameOf(editing)}`} onClose={() => setEditing(null)} />}
    </>
  );
}
export const SectionHead = ({ title, count, right, children }: { title: string; count?: number | undefined; right?: ReactNode; children?: ReactNode }) => (
  <header data-part className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-4 gap-y-2"><h2 className="flex items-center gap-2 text-lg font-medium text-ink-900">{title}{count !== undefined && <span className="rounded-full bg-white px-2 text-meta font-semibold tabular-nums text-ink-600 shadow-e1">{count}</span>}</h2>{children}<div className="ml-auto flex gap-2">{right}</div></header>
);
export const FindBox = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <label className="group flex h-9 w-60 max-md:order-last max-md:h-11 max-md:w-full max-md:focus-within:w-full items-center gap-2 rounded-xl bg-white pl-3 pr-1 text-ink-500 shadow-e1 transition-[width,box-shadow] duration-300 focus-within:w-72 focus-within:shadow-[0_0_0_2px_#17729E]"><Search size={15} aria-hidden className="shrink-0 transition-colors group-focus-within:text-brand-600" /><input type="text" role="searchbox" aria-label={label} placeholder="Buscar" value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-body max-md:text-base text-ink-900 outline-none placeholder:text-ink-500" />{value && <IconButton label="Borrar búsqueda" onClick={() => onChange('')} className="!h-7 !w-7"><X size={14} aria-hidden /></IconButton>}</label>
);
/** Primera columna: qué es, con su ícono, y un dato debajo. */
export const Who = ({ icon, name, note }: { icon: ReactNode; name: string; note?: ReactNode }) => (
  <span className="flex items-center gap-3">{icon}<span className="min-w-0"><b className="block truncate font-semibold text-ink-900">{name}</b>{note && <span className="block truncate text-meta text-ink-500">{note}</span>}</span></span>
);
export const Mark = ({ icon: Icon }: { icon: LucideIcon }) => <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 transition-colors duration-200 group-hover/row:bg-brand-600 group-hover/row:text-white"><Icon size={17} /></span>;
const ON = { label: 'Activo', tone: 'green' } as const, OFF = { label: 'Inactivo', tone: 'slate' } as const;
export const activeColumn = <T extends { active: boolean }>(): Column<T> => ({ key: 'active', head: 'Estado', w: '104px', cell: (r) => <StateBadge chip meta={r.active ? ON : OFF} /> });
/** Una sección entra desde el lado hacia el que se avanzó en el menú. */
export function Slide({ children, label, from }: { children: ReactNode; label: string; from: number }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (ref.current && from && !reduced()) glide(ref.current, { y: from * 26 }, { ease: EASE.out }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLeave(ref);
  return <section ref={ref} aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5">{children}</section>;
}

const LATER: CatalogName[] = ['providers', 'drivers', 'trucks', 'places', 'routes'];
export function CatalogForm({ name, fields, row, title, icon, submit = 'Guardar', focus, extra, send, onClose }: { icon: ReactNode; name: CatalogName; fields: FieldDef[]; row: object | null; title: string; submit?: string; /** En qué dato arrancar a escribir. */ focus?: string | undefined; /** Al pie, debajo de los datos. */ extra?: ReactNode; /** Guarda por su cuenta, cuando no es un solo pedido. */ send?: (body: Record<string, unknown>) => Promise<void | false>; onClose: () => void }) {
  const qc = useQueryClient(), save = useKeep(), data = row as Record<string, unknown> | null;
  const [values, setValues] = useState(() => toValues(fields, data)), [tried, setTried] = useState(false), touched = useRef(new Set<string>()), grid = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(() => fields.some((f) => f.more && f.key === focus));
  const used = fieldsFor(fields, data), errors = tried ? validate(fields, values, data) : {}, hasPoint = used.some((f) => f.type === 'point');
  const set = (k: string, v: string | boolean) => { touched.current.add(k); setValues((x) => { const n = { ...x, [k]: v }; for (const f of used) if (f.suggest && !touched.current.has(f.key)) n[f.key] = f.suggest(n); return n; }); };
  useEffect(() => { if (focus) grid.current?.querySelector<HTMLElement>(`[data-campo="${focus}"] :is(input, textarea, button)`)?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = used.filter((f) => !f.when || f.when(values)), more = shown.filter((f) => f.more), wide = open || more.some((f) => errors[f.key]);
  const draw = (f: FieldDef) => {
    const v = values[f.key], cls = cx('min-w-0', (f.wide || f.type === 'textarea') && 'col-span-full');
    if (f.type === 'bool') return <div key={f.key} data-field className={cx('flex items-end', cls)}><Switch label={f.label} on={v === true} onChange={(x) => set(f.key, x)} className="rounded-xl bg-tint px-3" /></div>;
    // Sin elegir se muestra el que le toca por su tipo, y no se manda nada.
    if (f.type === 'size') return <div key={f.key} data-field className={cls}><p className="mb-1 text-meta font-semibold text-ink-700">{f.label}</p><SizePicker value={(v || sizeFor(String(values['vehicleType'] ?? ''))) as TruckSize} onChange={(x) => set(f.key, x)} /></div>;
    const p = { value: String(v ?? ''), onChange: (e: { target: { value: string } }) => set(f.key, e.target.value) };
    return (
      <div key={f.key} data-campo={f.key} className={cls}><Field label={f.label} required={f.required ?? false} tip={f.tip} error={errors[f.key]}>
        {f.type === 'select' ? <Select {...p} placeholder={f.none ?? 'Elegí una opción'} options={f.options ?? []} />
          : f.type === 'textarea' ? <Textarea {...p} maxLength={f.max ?? 2000} /> : f.type === 'password' ? <Secret {...p} maxLength={f.max ?? 200} />
            : <Input {...p} maxLength={f.max ?? 200} type={f.type === 'email' || f.type === 'tel' ? f.type : 'text'} inputMode={f.type === 'number' ? 'decimal' : f.type === 'integer' ? 'numeric' : undefined} autoComplete="off" />}
      </Field></div>
    );
  };
  return (
    <FormDialog title={title} icon={icon} submit={submit} size={hasPoint ? 'lg' : 'md'} onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (Object.keys(validate(fields, values, data)).length) return false;
      const body = buildBody(fields, values, data);
      if (data && !Object.keys(body).length) return;
      if (send) return send(body);
      const id = String(data?.['id']);
      // Usuarios lleva contraseñas y los rastreadores, su clave: eso no se guarda en el equipo.
      if (LATER.includes(name)) {
        const who = ['model', 'plate', 'legalName', 'fullName', 'name'].map((k) => values[k]).find((v) => v), label = data ? title : `${title}${who ? ` ${String(who)}` : ''}`;
        await save({ method: data ? 'patch' : 'post', path: data ? `/${name}/${id}` : `/${name}`, body, label, ...(data ? { was: { list: `/${name}`, id, values: Object.fromEntries(Object.keys(body).map((k) => [k, data[k] ?? null])) } } : {}) }, 'Guardado', 'catalog', 'live', '/trips', 'dashboard');
        return;
      }
      if (data) await api.patch(`/${name}/${id}`, body); else await api.post(`/${name}`, body);
      await refresh(qc, 'catalog');
      void refresh(qc, 'live', '/trips', 'dashboard');
      toast('Guardado');
    }}>
      <div ref={grid} className={cx('grid gap-x-3.5 gap-y-3', hasPoint ? 'md:grid-cols-[280px_minmax(0,1fr)]' : '')}>
        <div className={cx('grid content-start gap-x-3.5 gap-y-3', !hasPoint && 'md:grid-cols-2')}>
          {shown.filter((f) => !f.more).map(draw)}
        </div>
        {hasPoint && <PointMap values={values} onPick={(lat, lon) => set('point', pointText(lat, lon))} />}
        {more.length > 0 && <div data-field className="border-t border-ink-100 pt-2"><button type="button" aria-expanded={wide} onClick={() => setOpen(!wide)} className="-ml-2 flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-body font-semibold text-brand-700 transition-colors hover:bg-brand-50"><ChevronDown size={16} aria-hidden className={cx('transition-transform duration-200', !wide && '-rotate-90')} />Más datos</button>
          {wide && <Appear className="mt-2 grid content-start gap-x-3.5 gap-y-3 md:grid-cols-2">{more.map(draw)}</Appear>}</div>}
      </div>
      {extra}
    </FormDialog>
  );
}

/** Contraseña que se puede mirar: quien la carga se la tiene que pasar al conductor. */
function Secret(p: ComponentProps<'input'>) {
  const [seen, setSeen] = useState(false);
  return <span className="relative block"><Input {...p} type={seen ? 'text' : 'password'} autoComplete="new-password" className="!pr-11" /><IconButton label={seen ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setSeen(!seen)} className="!absolute right-1 top-1/2 -translate-y-1/2 !text-ink-500 max-md:!h-10 max-md:!w-10">{seen ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}</IconButton></span>;
}

function PointMap({ values, onPick }: { values: Record<string, string | boolean>; onPick: (lat: number, lon: number) => void }) {
  const text = String(values['point'] ?? ''), radius = Number(values['radiusM']), kind = String(values['kind'] || 'POI') as Place['kind'], label = String(values['name'] || 'Lugar elegido');
  const places = useMemo<Place[]>(() => { const p = parsePoint(text); return p ? [{ id: 'elegido', name: label, kind, ...p, radiusM: radius >= 20 && radius <= 5000 ? radius : 150 }] : []; }, [text, radius, kind, label]);
  return <MapView className="h-[420px] max-h-[56vh] rounded-xl" places={places} onPickLocation={onPick} />;
}
