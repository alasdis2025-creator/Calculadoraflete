// El enlace que se envía: instala la app sin ingresar al sistema.
import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ApiError, SERVER } from '../lib/api.ts';
import { DOWNLOAD, installUrl, megabytes, type LatestApp } from '../lib/release.ts';
import { cx, ErrorState, Loading } from '../ui/kit.tsx';
import { useCascade } from '../ui/motion.tsx';
import { QrCode } from '../ui/QrCode.tsx';

const STEPS = ['Descargá', 'Abrí el archivo', 'Permití e instalá'];
export function Install() {
  const [app, setApp] = useState<LatestApp | null | undefined>(undefined), [error, setError] = useState<unknown>(null), box = useRef<HTMLDivElement>(null), android = /Android/i.test(navigator.userAgent), phone = android || /iPhone|iPad/.test(navigator.userAgent);
  const load = () => { setError(null); fetch(`${SERVER}/v1/app/android`, { cache: 'no-store' }).then(async (r) => { if (!r.ok) throw new ApiError(r.status, 'ERROR', 'El servidor tuvo un problema.'); setApp(((await r.json()) as { release: LatestApp | null }).release); }).catch((e: unknown) => setError(e instanceof ApiError ? e : new ApiError(0, 'SIN_RED', 'Sin conexión con el servidor.'))); };
  useEffect(load, []);
  useCascade(box, 0);
  return (
    <main className="grid h-dvh place-items-center overflow-auto p-4">
      <div ref={box} className="panel w-full max-w-sm p-8 text-center">
        <img data-a src="/icono-192.png" alt="" width={88} height={88} className="mx-auto h-22 w-22 rounded-[22px] shadow-e2" />
        <h1 data-a className="title mt-5 text-[32px] leading-none">ALAS Fleet</h1>
        {error ? <ErrorState compact error={error} retry={load} /> : app === undefined ? <Loading rows={2} /> : !app ? <p className="mt-3 text-body text-ink-600">Todavía no hay una versión para descargar.</p> : <>
          <p className="mt-2 text-meta tabular-nums text-ink-500">Versión {app.versionName} · {megabytes(app.sizeBytes)}</p>
          {!phone && <div className="mt-5 grid place-items-center rounded-2xl bg-tint p-4"><QrCode text={installUrl(location.origin)} className="h-44 w-44 rounded-xl" /></div>}
          {phone && !android ? <p className="mt-5 rounded-xl bg-amber-50 px-3 py-2.5 text-body text-amber-900">Por ahora, solo para Android.</p> : <>
            <a href={DOWNLOAD} download className="mt-6 flex h-14 w-full items-center justify-center gap-2.5 rounded-full bg-linear-to-b from-brand-500 to-brand-700 text-base font-semibold text-white shadow-pill transition active:scale-[.97]"><Download size={19} aria-hidden />Descargar</a>
            <ol className="mt-6 grid grid-cols-3 gap-2">{STEPS.map((s, i) => <li key={s} className={cx('text-meta leading-tight text-ink-600')}><span aria-hidden className="mx-auto mb-1.5 grid h-7 w-7 place-items-center rounded-full bg-brand-50 text-body font-semibold text-brand-700">{i + 1}</span>{s}</li>)}</ol></>}
        </>}
      </div>
    </main>
  );
}
