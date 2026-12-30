import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleDollarSign } from 'lucide-react';
import type { Currency } from '@alas/core/types';
import { nameOf, named } from '../../lib/fleet.ts';
import { date, dayPy, parseDecimal, price, toInput } from '../../lib/format.ts';
import { CURRENCY, options, TARIFF_LEVEL } from '../../lib/labels.ts';
import { refresh, useCatalog } from '../../lib/queries.ts';
import { api } from '../../lib/session.tsx';
import { priceText } from '../../lib/tariffs.ts';
import { nextPrice, priceFor, priceWithoutOwn } from '../../lib/truck-price.ts';
import type { Truck } from '../../lib/types.ts';
import { cx, Field, Input, NoData, Notice, Segmented, Select } from '../../ui/kit.tsx';
import { FormDialog } from '../../ui/dialog.tsx';
import { toast } from '../../ui/toast.tsx';

/** Lo que cobra un camión, a la vista. Con permiso, se toca para cambiarlo. */
export function PriceTag({ truck, onEdit, className, short }: { /** El importe arriba y su unidad abajo, para lugares angostos. */ short?: boolean; truck: Truck; onEdit?: ((t: Truck) => void) | undefined; className?: string }) {
  const tariffs = useCatalog('tariffs').data, today = dayPy(api.now()), now = tariffs && priceFor(truck, tariffs, today), next = tariffs && nextPrice(truck, tariffs, today);
  if (!tariffs) return <NoData />;
  const text = now ? priceText(now.tariff, now.tariff.currency) : '', [amount, unit] = text.split(' por ');
  const body = <><b className={cx('block truncate font-semibold tabular-nums', now ? 'text-ink-900' : 'text-amber-800')}>{now ? (short ? amount : text) : 'Sin precio'}</b>
    <span className="block truncate text-meta text-ink-500">{next ? `${priceText(next, next.currency)} desde el ${date(next.validFrom)}` : now && short ? `por ${unit}` : now ? (now.own ? 'Precio propio' : `Precio ${now.level === 'GENERAL' ? 'general' : `por ${TARIFF_LEVEL[now.level].toLowerCase()}`}`) : onEdit ? 'Definir' : ''}</span></>;
  return onEdit ? <button type="button" aria-label={`Precio por km de ${nameOf(named(truck))}`} onClick={() => onEdit(truck)} className={cx('max-w-full rounded-[10px] px-2.5 py-1 text-left leading-tight transition hover:bg-brand-50 active:scale-[.97]', className)}>{body}</button> : <span className={cx('block leading-tight', className)}>{body}</span>;
}

export function PriceDialog({ truck, onClose }: { truck: Truck; onClose: () => void }) {
  const qc = useQueryClient(), tariffs = useCatalog('tariffs').data ?? [], today = dayPy(api.now()), now = priceFor(truck, tariffs, today), hasOwn = !!now?.own || !!nextPrice(truck, tariffs, today);
  const [mode, setMode] = useState<'propio' | 'otro'>('propio'), [tried, setTried] = useState(false), [f, setF] = useState({ price: now?.own ? toInput(now.tariff.pricePerKm) : '', currency: (now?.tariff.currency ?? 'PYG') as Currency, validFrom: today });
  const amount = parseDecimal(f.price), bad = amount === null || Number(amount) <= 0 || (amount.split('.')[1]?.length ?? 0) > 4, badDate = !f.validFrom || f.validFrom < today, own = mode === 'propio', rest = priceWithoutOwn(truck, tariffs, badDate ? today : f.validFrom);
  return (
    <FormDialog title={`Precio de ${nameOf(named(truck))}`} icon={<CircleDollarSign size={20} />} submit="Guardar precio" onClose={onClose} disabled={!own && !hasOwn} onSubmit={async () => {
      setTried(true);
      if (badDate || (own && bad)) return false;
      await api.post(`/trucks/${truck.id}/price`, { pricePerKm: own ? amount : null, currency: f.currency, validFrom: f.validFrom });
      await refresh(qc, 'catalog'); void refresh(qc, 'dashboard', 'live'); toast('Precio guardado');
    }}>
      {hasOwn && <div data-field><Segmented grid label="Qué precio usa" value={mode} onChange={setMode} options={[{ value: 'propio', label: 'Precio propio' }, { value: 'otro', label: !rest ? 'Sin precio propio' : rest.level === 'GENERAL' ? 'Precio general' : `Por ${TARIFF_LEVEL[rest.level].toLowerCase()}` }]} /></div>}
      {own ? <div className="grid grid-cols-[1.5fr_1fr] gap-3">
        <Field label="Precio por km" required hint={bad ? undefined : `${price(amount, f.currency)} por km`} error={bad && (tried || f.price) ? 'Ejemplo: 4.800' : null}><Input autoFocus inputMode="decimal" value={f.price} placeholder="4.800" onChange={(e) => setF({ ...f, price: e.target.value })} className="!text-xl font-light tabular-nums" /></Field>
        <Field label="Moneda" required><Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value as Currency })} options={options(CURRENCY)} /></Field>
      </div> : <Notice tone={rest ? 'brand' : 'amber'}>{rest ? <>Va a cobrar <b>{priceText(rest.tariff, rest.tariff.currency)}</b>.</> : 'No hay otro precio cargado: quedaría sin precio.'}</Notice>}
      <Field label="Vale desde" required tip="Para los viajes que salgan desde ese día" error={badDate ? 'Desde hoy en adelante.' : null}><Input type="date" min={today} value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} /></Field>
    </FormDialog>
  );
}
