import { useEffect, useRef, useState } from 'react';
import { Check, CloudUpload } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useLink } from '../lib/link.ts';
import { refresh } from '../lib/queries.ts';
import { tracker, useTracker } from '../lib/tracker.ts';
import { TruckLive } from '../map/TruckPreview.tsx';
import { Button, cx } from '../ui/kit.tsx';
import { gsap, reduced, useGSAP } from '../ui/motion.tsx';
import { play } from '../ui/sound.ts';

type Phase = 'ENVIANDO' | 'LISTO' | 'GUARDADO';
const WAIT_MS = 7_000, SKIP_MS = 6_000, BYE_MS = 1_500;

/** Al entrar, o cuando vuelve la conexión, primero salen los repartos que quedaron en el equipo. En pleno viaje no: van por detrás. */
export function SendingGate() {
  const { late, trip } = useTracker(), ready = late.trips - late.stuck, [phase, setPhase] = useState<Phase | null>(null), up = useLink(), seen = useRef(false), total = useRef({ left: 0, trips: 0 });
  const free = !trip, qc = useQueryClient(), before = useRef(0);
  // Cada viaje que llega ya se ve en el mapa y en las listas.
  useEffect(() => { if (late.trips < before.current) void refresh(qc, 'live', 'live-tracks', 'start-options', '/trips', 'dashboard'); before.current = late.trips; }, [late.trips, qc]);
  useEffect(() => { if (phase === 'LISTO') play('enviado'); }, [phase]);
  useEffect(() => {
    // Una vez por cada vuelta de la conexión: si la persona eligió seguir, no insiste. Sin servidor no aparece.
    if (!ready || up === false) { seen.current = false; return; }
    if (!free || up !== true || phase !== null || seen.current) return;
    seen.current = true; total.current = { left: 0, trips: 0 }; setPhase('ENVIANDO'); tracker.wake();
  }, [free, ready, up, phase]);
  total.current = { left: Math.max(total.current.left, late.left), trips: Math.max(total.current.trips, ready) };
  // Terminó, o no hay respuesta: ninguna de las dos deja a nadie esperando.
  useEffect(() => { if (phase === 'ENVIANDO' && !ready) { const t = setTimeout(() => setPhase('LISTO'), 700); return () => clearTimeout(t); } return undefined; }, [phase, ready]);
  useEffect(() => { if (phase !== 'ENVIANDO' || !ready || late.sending) return; const t = setTimeout(() => setPhase('GUARDADO'), WAIT_MS); return () => clearTimeout(t); }, [phase, ready, late.sending, late.left]);
  if (!phase) return null;
  const { left, trips } = total.current;
  return <Sheet phase={phase} done={left ? 1 - late.left / left : 0} at={Math.min(trips, trips - ready + 1)} trips={trips} onClose={() => setPhase(null)} />;
}

function Sheet({ phase, done, at, trips, onClose }: { phase: Phase; done: number; at: number; trips: number; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), bar = useRef<HTMLSpanElement>(null), [skip, setSkip] = useState(false), sending = phase === 'ENVIANDO';
  useEffect(() => { const d = box.current; d?.showModal(); const t = setTimeout(() => setSkip(true), SKIP_MS); return () => { clearTimeout(t); d?.close(); }; }, []);
  const { contextSafe } = useGSAP(() => {
    if (reduced()) return;
    gsap.from('[data-velo]', { autoAlpha: 0, duration: 0.4, ease: 'power2.out' });
    gsap.from('[data-hoja]', { y: 40, scale: 0.92, autoAlpha: 0, duration: 0.65, ease: 'expo.out' });
    gsap.from('[data-hoja] [data-a]', { y: 14, autoAlpha: 0, duration: 0.5, stagger: 0.06, delay: 0.12, ease: 'power3.out' });
  }, { scope: box });
  const close = contextSafe(() => {
    if (reduced()) { onClose(); return; }
    gsap.to('[data-velo]', { autoAlpha: 0, duration: 0.3 }); gsap.to('[data-hoja]', { y: 22, scale: 0.96, autoAlpha: 0, duration: 0.3, ease: 'power2.in', onComplete: onClose });
  });
  // Nunca vuelve atrás, y se ve que avanza desde el principio.
  useGSAP(() => { gsap.to(bar.current, { scaleX: sending ? Math.max(0.06, done) : 1, duration: reduced() ? 0 : 0.7, ease: 'power2.out' }); }, { dependencies: [done, sending] });
  useGSAP(() => { if (!sending && !reduced()) gsap.from('[data-sello]', { scale: 0.3, autoAlpha: 0, duration: 0.6, ease: 'back.out(1.9)' }); }, { dependencies: [sending], scope: box });
  useEffect(() => { if (sending) return; const t = setTimeout(close, BYE_MS); return () => clearTimeout(t); }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = sending ? 'Enviando tus repartos' : phase === 'LISTO' ? 'Todo enviado' : 'Quedó guardado';
  return (
    <dialog ref={box} aria-label={text} onCancel={(e) => { e.preventDefault(); if (skip) close(); }} className="fixed inset-0 m-0 grid h-dvh max-h-none w-dvw max-w-none place-items-center bg-transparent p-5 backdrop:bg-transparent">
      <div data-velo aria-hidden className="absolute inset-0 bg-[rgba(16,33,56,.42)] backdrop-blur-[3px]" />
      <div data-hoja className="relative w-[340px] max-w-full rounded-[28px] bg-white px-7 pb-7 pt-6 text-center shadow-e3">
        <div data-a className="relative mx-auto grid h-[120px] place-items-center">
          {sending ? <TruckLive size="GRANDE" speedMps={18} className="h-[120px] w-auto" /> : <span data-sello aria-hidden className={cx('grid h-16 w-16 place-items-center rounded-full text-white', phase === 'LISTO' ? 'bg-emerald-600' : 'bg-brand-600')}>{phase === 'LISTO' ? <Check size={32} strokeWidth={2.5} /> : <CloudUpload size={29} />}</span>}
        </div>
        <h2 data-a role="status" className="mt-3 text-[23px] font-light leading-8 tracking-[-.01em] text-ink-900">{text}</h2>
        <p data-a className="mt-0.5 min-h-5 text-sm tabular-nums text-ink-500">{sending ? (trips > 1 ? `${at} de ${trips}` : 'Un momento') : phase === 'LISTO' ? '' : 'Se envía solo'}</p>
        <div data-a role="progressbar" aria-label="Envío" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)} className="envio relative mt-5 h-1.5 overflow-hidden rounded-full bg-brand-50"><span ref={bar} className={cx('absolute inset-0 origin-left scale-x-0 rounded-full bg-linear-to-r from-brand-500 to-brand-700', sending && 'envio-luz')} /></div>
        <div className={cx('grid transition-[grid-template-rows,opacity] duration-300', sending && skip ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}><div className="overflow-hidden"><Button className="mt-5 w-full" tabIndex={sending && skip ? 0 : -1} onClick={close}>Seguir</Button></div></div>
      </div>
    </dialog>
  );
}
