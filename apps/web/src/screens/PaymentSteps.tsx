import { Check } from 'lucide-react';
import { useRef } from 'react';
import { SETTLEMENT_STATUS } from '../lib/labels.ts';
import type { SettlementStatus } from '../lib/types.ts';
import { cx } from '../ui/kit.tsx';
import { useCascade } from '../ui/motion.tsx';

const DONE: Record<SettlementStatus, number> = { BORRADOR: 1, APROBADA: 2, PAGADA: 3, ANULADA: 0 };

/** Para una fila: tres tramos (creado, aprobado, pagado) y el estado al lado. */
export function StepBar({ status }: { status: SettlementStatus }) {
  const n = DONE[status];
  return (
    <span className="inline-flex max-w-full items-center gap-2.5">
      <span aria-hidden className="flex shrink-0 gap-1">{[1, 2, 3].map((i) => <i key={i} className={cx('h-1 w-4 rounded-full', i > n ? 'bg-ink-200' : n === 3 ? 'bg-emerald-500' : 'bg-brand-500')} />)}</span>
      <span className="truncate text-ink-700">{SETTLEMENT_STATUS[status].label}</span>
    </span>
  );
}

/** Para el detalle: cada paso con quién y cuándo. */
export function StepLine({ status, steps }: { status: SettlementStatus; steps: { label: string; note?: string | null | undefined }[] }) {
  const ref = useRef<HTMLOListElement>(null), n = DONE[status];
  useCascade(ref, status);
  return (
    <ol ref={ref} aria-label="Avance del pago" className="grid grid-cols-3">
      {steps.map((s, i) => { const done = i < n, next = i === n && status !== 'ANULADA'; return (
        <li key={s.label} aria-current={next ? 'step' : undefined} className="min-w-0">
          <div aria-hidden className="flex items-center">
            <span data-a className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-full text-meta font-semibold', done ? 'bg-brand-600 text-white' : next ? 'bg-white text-brand-700 ring-2 ring-inset ring-brand-500' : 'bg-ink-100 text-ink-500')}>{done ? <Check size={15} strokeWidth={2.6} /> : i + 1}</span>
            {i < steps.length - 1 && <span className="mx-2 h-0.5 flex-1 overflow-hidden rounded-full bg-ink-200">{i + 1 < n && <i data-grow className="block h-full bg-brand-600" />}</span>}
          </div>
          <p className={cx('mt-2 text-body', done || next ? 'font-semibold text-ink-900' : 'text-ink-500')}>{s.label}{done && <span className="sr-only">, hecho</span>}</p>
          {s.note && <p className="break-words pr-3 text-meta text-ink-500">{s.note}</p>}
        </li>); })}
    </ol>
  );
}
