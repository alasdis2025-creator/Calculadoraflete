// La app Android: descargarla, enviarla y publicar versiones.
import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, FileUp, MessageCircle, Send, Share2, Smartphone, Upload } from 'lucide-react';
import { app } from '../../lib/in-app.ts';
import { dateTime, NO_DATA } from '../../lib/format.ts';
import { checkApk, DOWNLOAD, installUrl, megabytes, onlyHere, publish, shareText, whatsapp, type AppRelease as Release } from '../../lib/release.ts';
import { api, useSession } from '../../lib/session.tsx';
import { Dialog, FormDialog } from '../../ui/dialog.tsx';
import { Badge, Button, buttonClass, cx, Empty, ErrorState, Field, Input, Loading, Notice } from '../../ui/kit.tsx';
import { QrCode } from '../../ui/QrCode.tsx';
import { toast } from '../../ui/toast.tsx';
import { SectionHead } from './Catalog.tsx';

const KEY = ['app-releases'];

function SendDialog({ onClose }: { onClose: () => void }) {
  const url = installUrl(location.origin), [copied, setCopied] = useState(false), field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    // Sin https el navegador no deja copiar solo: queda seleccionado.
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2_000); } catch { field.current?.select(); }
  };
  return (
    <Dialog title="Enviar la app" icon={<Send size={18} />} onClose={onClose}>
      <div className="space-y-4 overflow-y-auto px-6 pb-6 pt-2 max-md:px-5 max-md:pb-[max(20px,env(safe-area-inset-bottom))]">
        <div data-field className="grid place-items-center rounded-2xl bg-tint p-5"><QrCode text={url} className="h-48 w-48 rounded-xl" /></div>
        <div data-field className="flex h-12 items-center gap-1 rounded-xl pl-3.5 pr-1 ring-1 ring-inset ring-ink-200"><input ref={field} readOnly value={url} aria-label="Enlace" onFocus={(e) => e.target.select()} className="min-w-0 flex-1 truncate bg-transparent text-body text-ink-900 outline-none" />
          <Button small icon={copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} onClick={() => { void copy(); }}>{copied ? 'Copiado' : 'Copiar'}</Button></div>
        {onlyHere(location.hostname) && <Notice>Este enlace solo abre en esta computadora.</Notice>}
        <div data-field className="flex gap-2.5 [&>*]:min-h-12 [&>*]:flex-1">
          <a href={whatsapp(url)} target="_blank" rel="noreferrer" className={buttonClass('primary')}><MessageCircle size={17} aria-hidden />WhatsApp</a>
          {'share' in navigator && <Button icon={<Share2 size={16} aria-hidden />} onClick={() => { navigator.share({ title: 'ALAS Fleet', text: shareText(url) }).catch(() => undefined); }}>Más</Button>}
        </div>
      </div>
    </Dialog>
  );
}

function PublishDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(), token = useSession()?.token ?? '', input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null), [notes, setNotes] = useState(''), [sent, setSent] = useState<number | null>(null), [over, setOver] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const pick = (f: File | null | undefined) => { if (!f) return; const e = checkApk(f); setWrong(e); setFile(e ? null : f); };
  const submit = async () => {
    if (!file) return false;
    setSent(0);
    try { const r = await publish(file, notes, token, setSent); toast(`Versión ${r.versionName} publicada`); } finally { setSent(null); }
    await qc.invalidateQueries({ queryKey: KEY });
  };
  return (
    <FormDialog title="Nueva versión" submit="Publicar" icon={<Upload size={18} />} disabled={!file} onClose={onClose} onSubmit={submit}>
      <button data-field type="button" disabled={sent !== null} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
        className={cx('relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border-2 border-dashed px-4 py-5 text-left transition-colors', over ? 'border-brand-500 bg-brand-50' : 'border-ink-200 enabled:hover:border-brand-300 enabled:hover:bg-tint')}>
        <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><FileUp size={20} /></span>
        <span className="min-w-0 flex-1"><b className="block truncate text-sm font-semibold text-ink-900">{file?.name ?? 'Elegir APK'}</b>{file && <span className="block text-meta tabular-nums text-ink-500">{sent === null ? megabytes(file.size) : sent < 1 ? `Subiendo ${Math.floor(sent * 100)} %` : 'Revisando…'}</span>}</span>
        {sent !== null && <i aria-hidden className="absolute inset-x-0 bottom-0 h-1 origin-left bg-brand-600 transition-transform duration-200" style={{ transform: `scaleX(${sent})` }} />}
      </button>
      <input ref={input} type="file" accept=".apk,application/vnd.android.package-archive" aria-label="Archivo APK" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {wrong && <Notice tone="red">{wrong}</Notice>}
      <Field label="Novedades"><Input value={notes} maxLength={200} disabled={sent !== null} onChange={(e) => setNotes(e.target.value)} /></Field>
    </FormDialog>
  );
}

const HERO = 'inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition active:scale-95 sm:flex-none';
function Hero({ r, onSend }: { r: Release; onSend: () => void }) {
  return (
    <section aria-label="Última versión" className="relative shrink-0 overflow-hidden rounded-[20px] bg-linear-to-br from-brand-500 to-brand-800 p-6 text-white shadow-e2 max-md:p-5">
      <img src="/marca-alas.png" alt="" width={256} height={201} className="pointer-events-none absolute -right-3 top-1/2 h-[92%] w-auto max-w-none -translate-y-1/2 select-none opacity-[.14]" />
      <div className="relative flex items-center gap-4"><img src="/icono-192.png" alt="" width={64} height={64} className="h-16 w-16 rounded-2xl shadow-e2" />
        <div className="min-w-0"><p className="text-[24px] font-light leading-tight tracking-[-.01em]">ALAS Fleet {r.versionName}</p><p className="mt-0.5 text-meta tabular-nums text-white/80">Android · {megabytes(r.sizeBytes)} · {dateTime(r.createdAt)}</p></div></div>
      {r.notes && <p className="relative mt-3 max-w-xl break-words text-body text-white/90">{r.notes}</p>}
      <div className="relative mt-5 flex gap-2.5"><a href={DOWNLOAD} download className={cx(HERO, 'bg-white text-brand-800 hover:bg-brand-50')}><Download size={17} aria-hidden />Descargar</a><button type="button" onClick={onSend} className={cx(HERO, 'bg-white/15 hover:bg-white/25')}><Send size={16} aria-hidden />Enviar</button></div>
    </section>
  );
}

export function AppRelease() {
  const qc = useQueryClient(), q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<{ items: Release[] }>('/app/releases', undefined, signal).then((r) => r.items) }), rows = q.data, latest = rows?.find((r) => r.active);
  const [open, setOpen] = useState<'enviar' | 'publicar' | Release | null>(null), close = () => setOpen(null);
  const toggle = useMutation({ mutationFn: (r: Release) => api.patch(`/app/releases/${r.id}`, { active: !r.active }), onSuccess: (_, r) => { toast(r.active ? 'Versión retirada' : 'Versión publicada'); return qc.invalidateQueries({ queryKey: KEY }); } });
  const add: ReactNode = !app && <Button kind="primary" icon={<Upload size={16} aria-hidden />} onClick={() => setOpen('publicar')}>Subir versión</Button>;
  return <>
    <SectionHead title="App" right={!!rows?.length && add} />
    {!rows ? <div className="card">{q.error ? <ErrorState error={q.error} retry={q.refetch} /> : <Loading rows={4} />}</div> : !rows.length ? <div className="card"><Empty title="Todavía no hay una app para descargar" icon={<Smartphone size={20} />}>{add}</Empty></div> : <>
      {latest ? <Hero r={latest} onSend={() => setOpen('enviar')} /> : <Notice>Todas las versiones están retiradas.</Notice>}
      <section aria-label="Versiones" className="card shrink-0 overflow-hidden"><header className="flex h-14 items-center px-5"><h3 className="text-sm font-semibold text-ink-900">Versiones</h3></header>
        <ul>{rows.map((r) => (
          <li key={r.id} className="flex min-h-16 items-center gap-3 border-t border-ink-100 px-5 py-2.5"><span className={cx('min-w-0 flex-1', !r.active && 'opacity-55')}><b className="flex items-center gap-2 text-body font-semibold text-ink-900">{r.versionName}{r === latest ? <Badge tone="green">Actual</Badge> : !r.active && <Badge>Retirada</Badge>}</b>
            <span className="block truncate text-meta text-ink-500">{[dateTime(r.createdAt), r.createdByName, r.notes].filter((x) => x && x !== NO_DATA).join(' · ')}</span></span>
            <Button small onClick={() => setOpen(r)}>{r.active ? 'Retirar' : 'Reponer'}</Button></li>))}</ul>
      </section></>}
    {open === 'enviar' ? <SendDialog onClose={close} /> : open === 'publicar' ? <PublishDialog onClose={close} /> : open && <FormDialog title={`${open.active ? 'Retirar' : 'Reponer'} la ${open.versionName}`} submit={open.active ? 'Retirar' : 'Reponer'} danger={open.active} onClose={close} onSubmit={async () => { await toggle.mutateAsync(open); }}><p className="text-body text-ink-700">{open.active ? 'Deja de ofrecerse. En los teléfonos que ya la tienen sigue instalada.' : 'Vuelve a ofrecerse a los teléfonos.'}</p></FormDialog>}
  </>;
}
