import type { TruckSize } from '../lib/types.ts';
// De su archivo y no del índice: el índice arrastra la librería del mapa.
import { TruckPreview } from '../map/TruckPreview.tsx';
import { TRUCK_SIZES } from '../map/truck-scale.ts';
import { cx } from './kit.tsx';

export const SIZE: Record<TruckSize, string> = { CHICO: 'Chico', GRANDE: 'Grande', ABIERTO: 'Abierto' };
/** Modelo con el que se dibuja el camión en el mapa. */
export function SizePicker({ value, onChange }: { value: TruckSize; onChange: (v: TruckSize) => void }) {
  return (
    <div role="group" aria-label="Modelo del camión" className="grid grid-cols-3 gap-1.5">
      {TRUCK_SIZES.map((s) => (
        <button key={s} type="button" aria-label={`Camión ${SIZE[s].toLowerCase()}`} aria-pressed={s === value} onClick={() => { if (s !== value) onChange(s); }}
          className={cx('flex flex-col items-center rounded-xl px-1 pb-2 pt-1.5 text-body font-semibold ring-1 ring-inset transition-colors', s === value ? 'bg-brand-50 text-brand-700 ring-brand-600' : 'text-ink-600 ring-ink-200 hover:text-brand-700')}>
          <span aria-hidden className="block w-full max-w-24"><TruckPreview size={s} className="w-full" /></span>{SIZE[s]}
        </button>
      ))}
    </div>
  );
}
