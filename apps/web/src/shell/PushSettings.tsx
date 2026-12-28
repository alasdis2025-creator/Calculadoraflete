import { useState } from 'react';
import { Bell, BellOff, Share } from 'lucide-react';
import { errorText } from '../lib/api.ts';
import { disablePush, enablePush, usePush } from '../lib/push.ts';
import { useMe } from '../lib/session.tsx';
import { cx } from '../ui/kit.tsx';

function Switch({ label, on, busy, onChange }: { label: string; on: boolean; busy: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={busy} aria-busy={busy || undefined} onClick={() => onChange(!on)} className="flex min-h-10 w-full items-center justify-between gap-3 text-body font-medium text-ink-800">{label}
      <span aria-hidden className={cx('h-6 w-10 rounded-full p-0.5 transition-colors', on ? 'bg-brand-600' : 'bg-ink-300', busy && 'animate-pulse')}><i className={cx('block h-5 w-5 rounded-full bg-white shadow-e1 transition-transform motion-reduce:transition-none', on && 'translate-x-4')} /></span></button>
  );
}
/** Notificaciones de este equipo, en "Tu cuenta". */
export function PushSettings() {
  const me = useMe(), { state, trips } = usePush(), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), starting = state === 'activando', on = state === 'activas' || starting;
  if (state === 'no-disponible' || state === 'cargando') return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(null); try { await f(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const note = 'flex items-start gap-2 py-1 text-meta text-ink-600';
  return (
    <div className="mb-3 border-y border-ink-100 py-1.5">
      {state === 'instalar' ? <p className={note}><Share size={15} aria-hidden className="mt-0.5 shrink-0" />Para recibir notificaciones: Compartir → Agregar a inicio.</p>
        : state === 'bloqueadas' ? <p className={note}><BellOff size={15} aria-hidden className="mt-0.5 shrink-0" />Notificaciones bloqueadas. Permitilas en los ajustes del navegador.</p>
        : <>
          <Switch label="Notificaciones" on={on} busy={busy || starting} onChange={(v) => { void run(() => (v ? enablePush() : disablePush())); }} />
          {on && me.can('alerts.view') && <Switch label="También los viajes" on={trips} busy={busy || starting} onChange={(v) => { void run(() => enablePush(v)); }} />}
        </>}
      {error && <p role="alert" className="flex items-center gap-2 pb-1 text-meta text-red-700"><Bell size={14} aria-hidden />{error}</p>}
    </div>
  );
}
