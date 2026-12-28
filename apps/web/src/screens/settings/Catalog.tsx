import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { buildBody, fieldsFor, parsePoint, pointText, toValues, validate, type FieldDef } from '../../lib/form.ts';
import { sizeFor } from '../../lib/fleet.ts';
import type { TruckSize } from '../../lib/types.ts';
import { refresh, useCatalog, type CatalogName } from '../../lib/queries.ts';
import { api, useMe } from '../../lib/session.tsx';
import type { Place } from '../../map/types.ts';
import { Button, Check, cx, Empty, Field, IconButton, Input, Select, Textarea } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { SizePicker } from '../../ui/SizePicker.tsx';
import { MapView } from '../../ui/MapView.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { toast } from '../../ui/toast.tsx';

interface Props<T> {
  name: CatalogName; title: string; /** "proveedor", "ruta": para los títulos. */ one: string; /** Concordancia: nuevo o nueva. */ feminine?: boolean;
  columns: Column<T>[]; fields: FieldDef[]; search: (r: T) => (string | null | undefined)[]; nameOf: (r: T) => string;
  actions?: (r: T) => ReactNode; actionsWidth?: number; dim?: (r: T) => boolean; empty?: string;
}
/** Pantalla de un maestro: buscar, listar, agregar y editar. */
export function CatalogScreen<T extends { id: string }>({ name, title, one, feminine, columns, fields, search, nameOf, actions, actionsWidth = 0, dim, empty }: Props<T>) {
  const me = useMe(), q = useCatalog(name), rows = q.data as unknown as T[] | undefined, canEdit = me.can('catalog.edit');
  const [text, setText] = useState(''), needle = useDeferredValue(text.trim().toLowerCase()), [editing, setEditing] = useState<T | 'new' | null>(null);
  const shown = useMemo(() => (needle ? rows?.filter((r) => search(r).some((s) => s?.toLowerCase().includes(needle))) : rows), [rows, needle, search]);
  const add = <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setEditing('new')}>{feminine ? 'Nueva' : 'Nuevo'} {one}</Button>;
  const all: Column<T>[] = canEdit ? [...columns, { key: 'edit', head: '', w: `${44 + actionsWidth}px`, right: true, cell: (r) => <span className="flex items-center justify-end gap-1">{actions?.(r)}<IconButton label={`Editar ${nameOf(r)}`} onClick={() => setEditing(r)}><Pencil size={15} aria-hidden /></IconButton></span> }] : columns;
  return (
    <>
      <SectionHead title={title} right={canEdit && add}><input type="search" aria-label={`Buscar en ${title.toLowerCase()}`} placeholder="Buscar" className="control max-w-60" value={text} onChange={(e) => setText(e.target.value)} /></SectionHead>
      <DataTable label={title} rows={shown} columns={all} rowKey={(r) => r.id} error={q.error} retry={q.refetch} onRow={canEdit ? setEditing : undefined} {...(dim ? { dim } : {})}
        empty={<Empty title={rows?.length ? 'Nada coincide' : empty ?? 'Sin datos cargados'}>{!rows?.length && canEdit && add}</Empty>} />
      {editing && <CatalogForm name={name} fields={fields} row={editing === 'new' ? null : editing} title={editing === 'new' ? `${feminine ? 'Nueva' : 'Nuevo'} ${one}` : `Editar ${nameOf(editing)}`} onClose={() => setEditing(null)} />}
    </>
  );
}
export const SectionHead = ({ title, right, children }: { title: string; right?: ReactNode; children?: ReactNode }) => (
  <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-3"><h2 className="text-lg font-medium text-ink-900">{title}</h2>{children}<div className="ml-auto flex gap-2">{right}</div></header>
);

function CatalogForm({ name, fields, row, title, onClose }: { name: CatalogName; fields: FieldDef[]; row: object | null; title: string; onClose: () => void }) {
  const qc = useQueryClient(), data = row as Record<string, unknown> | null;
  const [values, setValues] = useState(() => toValues(fields, data)), [tried, setTried] = useState(false);
  const used = fieldsFor(fields, data), errors = tried ? validate(fields, values, data) : {}, hasPoint = used.some((f) => f.type === 'point');
  const set = (k: string, v: string | boolean) => setValues((x) => ({ ...x, [k]: v }));
  return (
    <FormDialog title={title} submit="Guardar" size={hasPoint ? 'lg' : 'md'} onClose={onClose} onSubmit={async () => {
      setTried(true);
      if (Object.keys(validate(fields, values, data)).length) return false;
      const body = buildBody(fields, values, data);
      if (data) { if (!Object.keys(body).length) return; await api.patch(`/${name}/${String(data['id'])}`, body); } else await api.post(`/${name}`, body);
      await refresh(qc, 'catalog');
      void refresh(qc, 'live', '/trips', 'dashboard');
      toast('Guardado');
    }}>
      <div className={cx('grid gap-x-3.5 gap-y-3', hasPoint ? 'md:grid-cols-[280px_minmax(0,1fr)]' : '')}>
        <div className={cx('grid content-start gap-x-3.5 gap-y-3', !hasPoint && 'md:grid-cols-2')}>
          {used.map((f) => {
            const v = values[f.key], cls = f.wide || f.type === 'textarea' ? 'col-span-full' : '';
            if (f.type === 'bool') return <div key={f.key} className="flex items-end"><Check label={f.label} checked={v === true} onChange={(x) => set(f.key, x)} /></div>;
            // Sin elegir se muestra el que le toca por su tipo, y no se manda nada.
            if (f.type === 'size') return <div key={f.key}><p className="mb-1 text-meta font-semibold text-ink-700">{f.label}</p><SizePicker value={(v || sizeFor(String(values['vehicleType'] ?? ''))) as TruckSize} onChange={(x) => set(f.key, x)} /></div>;
            const p = { value: String(v ?? ''), onChange: (e: { target: { value: string } }) => set(f.key, e.target.value) };
            return (
              <Field key={f.key} label={f.label} required={f.required ?? false} tip={f.tip} error={errors[f.key]} className={cls}>
                {f.type === 'select' ? <Select {...p} placeholder={f.none ?? 'Elegí una opción'} options={f.options ?? []} />
                  : f.type === 'textarea' ? <Textarea {...p} maxLength={f.max ?? 2000} />
                    : <Input {...p} maxLength={f.max ?? 200} type={f.type === 'password' || f.type === 'email' || f.type === 'tel' ? f.type : 'text'} inputMode={f.type === 'number' ? 'decimal' : f.type === 'integer' ? 'numeric' : undefined} autoComplete={f.type === 'password' ? 'new-password' : 'off'} />}
              </Field>
            );
          })}
        </div>
        {hasPoint && <PointMap values={values} onPick={(lat, lon) => set('point', pointText(lat, lon))} />}
      </div>
    </FormDialog>
  );
}

function PointMap({ values, onPick }: { values: Record<string, string | boolean>; onPick: (lat: number, lon: number) => void }) {
  const text = String(values['point'] ?? ''), radius = Number(values['radiusM']), kind = String(values['kind'] || 'POI') as Place['kind'], label = String(values['name'] || 'Lugar elegido');
  const places = useMemo<Place[]>(() => { const p = parsePoint(text); return p ? [{ id: 'elegido', name: label, kind, ...p, radiusM: radius >= 20 && radius <= 5000 ? radius : 150 }] : []; }, [text, radius, kind, label]);
  return <MapView className="h-[420px] max-h-[56vh] rounded-xl" places={places} onPickLocation={onPick} />;
}
