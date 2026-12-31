import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { MonitorCog } from 'lucide-react';
import { ApiError } from '../lib/api.ts';
import { previewing } from '../lib/preview.ts';
import { isDown, LOOK_MS, LOST_MS, step, WATCH, type ServerStatus } from '../lib/server.ts';
import { api, confirmSession, offlineSession } from '../lib/session.tsx';
import { tracker } from '../lib/tracker.ts';
import { notify } from '../ui/toast.tsx';

/** Mira si el servidor contesta, sin interrumpir a nadie: al volver se actualiza todo. Cómo está se ve en Ajustes → Servidor. */
export function useServer() {
  const qc = useQueryClient(), navigate = useNavigate();
  useEffect(() => {
    if (previewing) return;
    let w = WATCH, off = false, looking = false, windows = false, timer = 0; const stop = new AbortController();
    const settings = () => { void navigate('/ajustes/servidor'); };
    const look = async () => {
      if (looking) return;
      looking = true; clearTimeout(timer);
      try { await once(); } finally { looking = false; }
      if (!off && !gone) timer = window.setTimeout(() => void look(), w.misses ? Math.min(LOST_MS * w.misses, LOOK_MS) : LOOK_MS);
    };
    let gone = false;
    const once = async () => {
      // Quien entró sin servidor primero se confirma: sin eso no se le acepta nada.
      if (offlineSession()) { if (!(await confirmSession())) { w = { ...w, misses: w.misses + 1 }; return; } tracker.wake(); void qc.invalidateQueries(); }
      let r: ServerStatus | 'CAIDO' | null = null;
      try { r = await api.get<ServerStatus>('/server/status', undefined, stop.signal); }
      // Un servidor anterior no tiene esta consulta: no hay nada para avisar.
      catch (e) { if (off) return; if (e instanceof ApiError && e.status === 404) { gone = true; return; } if (isDown(e)) r = 'CAIDO'; }
      if (off) return;
      if (r) {
        const now = r === 'CAIDO' ? Date.now() : Date.parse(r.now), [next, say] = step(w, r, now); w = next;
        if (say?.kind === 'VOLVIO') { tracker.wake(); void qc.invalidateQueries(); }
        if (r !== 'CAIDO') {
          if (r.windowsRestart && !windows) { windows = true; notify({ id: 'windows', icon: <MonitorCog size={18} />, title: 'Windows necesita reiniciarse', text: 'Tocá para elegir el momento', stay: true, go: settings }); }
        }
      }
    };
    const seen = () => { if (document.visibilityState === 'visible') void look(); };
    void look(); document.addEventListener('visibilitychange', seen);
    return () => { off = true; stop.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', seen); };
  }, [qc, navigate]);
}
