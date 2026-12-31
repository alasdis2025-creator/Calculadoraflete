import { useEffect, useRef } from 'react';
import { LocateFixed, LocateOff } from 'lucide-react';
import { app } from '../../lib/in-app.ts';
import { gpsHelp, type GpsNeed } from '../../lib/gps-ready.ts';
import { Button } from '../../ui/kit.tsx';
import { gsap, reduced, useCascade, useGSAP } from '../../ui/motion.tsx';

/** Antes de salir: sin GPS no arranca. Al volver de los ajustes del teléfono se revisa solo. */
export function GpsGate({ need, onRetry, onAnyway }: { need: GpsNeed; onRetry: () => void; onAnyway: (() => void) | null }) {
  const box = useRef<HTMLDivElement>(null), help = gpsHelp(need, navigator.userAgent, !!app), weak = onAnyway !== null, retry = useRef(onRetry);
  retry.current = onRetry;
  useCascade(box, need, { y: 12 });
  useGSAP(() => { if (!reduced()) gsap.fromTo('[data-onda]', { scale: 0.55, opacity: 0.5 }, { scale: 1.5, opacity: 0, duration: 1.8, stagger: 0.6, repeat: -1, ease: 'power2.out' }); }, { scope: box });
  useEffect(() => {
    navigator.vibrate?.([200, 120, 200]);
    const back = () => { if (!document.hidden) retry.current(); };
    document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return (
    <div ref={box} role="alert" className="px-6 pb-5 pt-2 text-center">
      <div data-a className="relative mx-auto grid h-[104px] w-[104px] place-items-center">
        {[0, 1, 2].map((i) => <i key={i} data-onda aria-hidden className={`absolute inset-3 rounded-full border-2 opacity-0 ${weak ? 'border-amber-500' : 'border-red-500'}`} />)}
        <span className={`relative grid h-16 w-16 place-items-center rounded-full text-white shadow-e2 ${weak ? 'bg-amber-600' : 'bg-red-600'}`}>{weak ? <LocateFixed size={28} aria-hidden /> : <LocateOff size={28} aria-hidden />}</span>
      </div>
      <h3 data-a className="title mt-3 text-[22px]">{help.title}</h3>
      <p data-a className="mt-1.5 text-body text-ink-600">{help.how}</p>
      <div data-a className="mt-6 flex gap-2">{weak && <Button className="min-h-12 flex-1" onClick={onAnyway}>Iniciar igual</Button>}<Button kind="primary" className="min-h-12 flex-1" onClick={() => { if (app && need !== 'SENAL') app.gps(); else onRetry(); }}>{help.action}</Button></div>
    </div>
  );
}
