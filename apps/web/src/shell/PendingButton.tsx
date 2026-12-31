import { useRef, useState } from 'react';
import { CloudUpload, RefreshCw, Trash2 } from 'lucide-react';
import { ago } from '../lib/format.ts';
import { pending, retryPending, usePending, usePendingRunner } from '../lib/pending.ts';
import { useTracker } from '../lib/tracker.ts';
import { Dialog, DialogBody } from '../ui/dialog.tsx';
import { cx, IconButton } from '../ui/kit.tsx';
import { gsap, reduced, useGSAP } from '../ui/motion.tsx';

/** Lo que espera la conexión para salir. Sin nada pendiente, no se ve. */
export function PendingButton({ className, short }: { className?: string; /** Solo el número. */ short?: boolean }) {
  const items = usePending(), { late } = useTracker(), [open, setOpen] = useState(false), ref = useRef<HTMLButtonElement>(null), wrong = !!late.why || items.some((p) => p.error), n = items.length + (items.length || late.stuck ? late.trips : 0); // los viajes salen solos: acá solo si alguno necesita atención
  usePendingRunner();
  useGSAP(() => { if (n && ref.current && !reduced()) gsap.from(ref.current, { scale: 0.6, opacity: 0, duration: 0.45, ease: 'back.out(2)', clearProps: 'opacity,transform' }); }, { dependencies: [n > 0] });
  if (!n) return null;
  return <>
    <button ref={ref} type="button" onClick={() => setOpen(true)} title="Cambios por enviar" aria-label={`${n} por enviar`} className={cx('panel flex h-9 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-meta font-semibold tabular-nums hover:bg-brand-50', wrong ? 'text-red-700' : 'text-brand-700', className)}><CloudUpload size={17} aria-hidden />{short ? n : `${n} por enviar`}</button>
    {open && <Dialog title="Por enviar" icon={<CloudUpload size={19} />} onClose={() => setOpen(false)}><DialogBody>
      <ul className="divide-y divide-ink-100 pb-3">{late.trips > 0 && <li className="py-2.5"><b className="block text-body font-semibold text-ink-900">{late.trips === 1 ? '1 viaje' : `${late.trips} viajes`}</b><span className={cx('block text-meta', late.why ? 'font-semibold text-red-700' : 'text-ink-500')}>{late.why ?? 'Se envía solo'}</span></li>}{items.map((p) => <li key={p.id} className="flex items-center gap-2 py-2.5">
        <span className="min-w-0 flex-1"><b className="block truncate text-body font-semibold text-ink-900">{p.label}</b><span className={cx('block text-meta', p.error ? 'font-semibold text-red-700' : 'text-ink-500')}>{p.error ?? ago(p.at, Date.now())}</span></span>
        {p.error && <IconButton label={`Enviar igual: ${p.label}`} onClick={() => retryPending(p)}><RefreshCw size={16} aria-hidden /></IconButton>}
        <IconButton label={`Descartar: ${p.label}`} onClick={() => pending.drop(p.id)}><Trash2 size={16} aria-hidden /></IconButton>
      </li>)}</ul></DialogBody></Dialog>}
  </>;
}
