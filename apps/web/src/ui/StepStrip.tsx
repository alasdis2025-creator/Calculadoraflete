import { useRef, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from './kit.tsx';
import { useCascade, useMarker } from './motion.tsx';

export interface Step<T extends string> { id: T; label: string; /** Cuántos hay; en cero se ve apagado. */ n: number | undefined; figure: ReactNode; note?: ReactNode }
/** Las etapas de algo, en orden. Tocar una filtra la lista de abajo; tocarla de nuevo muestra todo. */
export function StepStrip<T extends string>({ label, steps, value, onChange }: { label: string; steps: Step<T>[]; value: T | null; onChange: (v: T | null) => void }) {
  const box = useRef<HTMLDivElement>(null), mark = useRef<HTMLSpanElement>(null);
  useMarker(box, mark, value);
  useCascade(box, 0);
  return (
    <div ref={box} role="group" aria-label={label} className="card relative grid shrink-0 grid-cols-4 gap-1.5 p-1.5 angosto:grid-cols-2">
      <span ref={mark} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 rounded-xl bg-brand-50 ring-1 ring-inset ring-brand-200" />
      {steps.map((s, i) => (
        <button key={s.id} type="button" aria-pressed={value === s.id} onClick={() => onChange(value === s.id ? null : s.id)} className="group relative min-w-0 rounded-xl px-5 py-4 text-left">
          <span data-a className="block">
            <span className={cx('block text-meta font-semibold transition-colors group-hover:text-brand-700', value === s.id ? 'text-brand-700' : 'text-ink-600')}>{s.label}</span>
            <span className={cx('figure mt-1.5 block truncate text-[26px]', !s.n && 'opacity-45')}>{s.figure}</span>
            {s.note !== undefined && <span className="mt-1 block min-h-[18px] truncate text-meta tabular-nums text-ink-500">{s.note}</span>}
          </span>
          {i < steps.length - 1 && <ChevronRight size={16} aria-hidden className="absolute -right-[11px] top-1/2 -translate-y-1/2 text-ink-300 angosto:hidden" />}
        </button>
      ))}
    </div>
  );
}
