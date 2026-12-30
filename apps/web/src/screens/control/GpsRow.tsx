import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, LocateFixed, LocateOff } from 'lucide-react';
import { isDesk, type GpsNeed } from '../../lib/gps-ready.ts';
import { locate, type Fix } from '../../lib/tracker.ts';
import { Button, cx } from '../../ui/kit.tsx';
import { gsap, reduced, useGSAP } from '../../ui/motion.tsx';

export type GpsNow = GpsNeed | 'REVISANDO' | 'ACTIVO' | null;
/** Estado del GPS mientras se arma la salida: al encenderlo o dar permiso se entera solo. null = acá no se puede saber. */
export function useGpsNow(watch = true): [GpsNow, () => Promise<GpsNeed | null>, Fix | null] {
  const [now, setNow] = useState<GpsNow>(watch ? 'REVISANDO' : null), [here, setHere] = useState<Fix | null>(null), on = useRef(true), asking = useRef<Promise<GpsNeed | null> | null>(null);
  const check = useCallback(() => asking.current ??= locate().then((r) => { if (on.current) { setNow(r.need ?? 'ACTIVO'); if (r.fix) setHere(r.fix); } return r.need; }, () => { if (on.current) setNow(null); return null; }).finally(() => { asking.current = null; }), []);
  useEffect(() => { on.current = true; return () => { on.current = false; }; }, []);
  useEffect(() => {
    if (!watch) return;
    on.current = true; void check();
    const back = () => { if (!document.hidden) void check(); };
    let status: PermissionStatus | null = null;
    void navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (!on.current) return; status = p; p.addEventListener('change', back); }, () => undefined);
    document.addEventListener('visibilitychange', back);
    return () => { document.removeEventListener('visibilitychange', back); status?.removeEventListener('change', back); };
  }, [check, watch]);
  // Encenderlo desde la barra del teléfono no siempre avisa. Sin permiso no se insiste: volvería a preguntar.
  const wait = now === 'APAGADO' || now === 'SENAL';
  useEffect(() => { if (!wait) return; const t = setInterval(() => { if (!document.hidden) void check(); }, 4_000); return () => clearInterval(t); }, [wait, check]);
  return [now, check, here];
}

export function GpsRow({ now, onActivate }: { now: GpsNow; onActivate: () => void }) {
  const box = useRef<HTMLDivElement>(null), ok = now === 'ACTIVO', none = (now === 'PRECISA' || now === 'SENAL') && isDesk(navigator.userAgent), looking = now === 'REVISANDO' || (now === 'SENAL' && !none);
  useGSAP(() => { if (ok && !reduced()) gsap.from('[data-ok]', { scale: 0, rotation: -40, duration: 0.5, ease: 'back.out(2.2)', clearProps: 'all' }); }, { scope: box, dependencies: [ok] });
  if (now === null) return null;
  return (
    <div ref={box} role="status" className={cx('mx-5 mb-3 flex h-12 items-center gap-2.5 rounded-xl pl-3 pr-2 text-body font-semibold transition-colors', ok ? 'bg-brand-50 text-brand-800' : looking || none ? 'bg-ink-100 text-ink-700' : 'bg-red-50 text-red-800')}>
      {ok || looking ? <LocateFixed size={18} aria-hidden /> : <LocateOff size={18} aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{ok ? 'GPS activo' : looking ? 'Buscando GPS' : none ? 'Este equipo no tiene GPS' : 'GPS apagado'}</span>
      {ok ? <span data-ok aria-hidden className="mr-1 grid h-6 w-6 place-items-center rounded-full bg-[#1D7FF2] text-white"><Check size={15} strokeWidth={3} /></span>
        : looking ? <LoaderCircle size={18} aria-hidden className="mr-1.5 animate-spin" /> : !none && <Button small kind="primary" onClick={onActivate}>Activar</Button>}
    </div>
  );
}
