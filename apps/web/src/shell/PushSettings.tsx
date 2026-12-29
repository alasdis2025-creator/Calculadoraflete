import { useState, type ReactNode } from 'react';
import { Bell, BellOff, Share } from 'lucide-react';
import { errorText } from '../lib/api.ts';
import { disablePush, enablePush, usePush } from '../lib/push.ts';
import { useMe } from '../lib/session.tsx';
import { Switch } from '../ui/kit.tsx';

/** Notificaciones de este equipo. En Ajustes, o en "Tu cuenta" para quien no entra a Ajustes. */
export function PushSettings({ className, fallback = null }: { className?: string; /** Si este navegador no puede. */ fallback?: ReactNode }) {
  const me = useMe(), { state, trips } = usePush(), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), starting = state === 'activando', on = state === 'activas' || starting;
  if (state === 'cargando') return null;
  if (state === 'no-disponible') return fallback;
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(null); try { await f(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const note = 'flex items-start gap-2 py-1 text-meta text-ink-600';
  return (
    <div className={className}>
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
