import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { MonitorCog, RefreshCw, ServerOff } from 'lucide-react';
import { ApiError } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { previewing } from '../lib/preview.ts';
import { isDown, LOOK_MS, LOST_MS, step, until, WATCH, type ServerStatus } from '../lib/server.ts';
import { api } from '../lib/session.tsx';
import { dismiss, notify, toast } from '../ui/toast.tsx';

const ID = 'servidor', SEEN = 'alas-fleet-corte';
/** Avisa en cualquier pantalla: el reinicio que viene, si el servidor no contesta y cuando vuelve. */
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
      if (!off && !gone) timer = window.setTimeout(() => void look(), w.misses ? LOST_MS : LOOK_MS);
    };
    let gone = false;
    const once = async () => {
      let r: ServerStatus | 'CAIDO' | null = null;
      try { r = await api.get<ServerStatus>('/server/status', undefined, stop.signal); }
      // Un servidor anterior no tiene esta consulta: no hay nada para avisar.
      catch (e) { if (off) return; if (e instanceof ApiError && e.status === 404) { gone = true; return; } if (isDown(e)) r = 'CAIDO'; }
      if (off) return;
      if (r) {
        const now = r === 'CAIDO' ? Date.now() : Date.parse(r.now), [next, say] = step(w, r, now); w = next;
        if (say?.kind === 'REINICIO') notify({ id: ID, icon: <RefreshCw size={18} />, title: `El servidor se reinicia ${until(say.at, now)}`, text: `A las ${time(say.at)}. Vuelve solo`, stay: true, urgent: say.last, go: () => {} });
        if (say?.kind === 'CANCELADO') { dismiss(ID); toast('Reinicio cancelado'); }
        if (say?.kind === 'CAIDO') notify({ id: ID, icon: say.planned ? <RefreshCw size={18} className="animate-spin" /> : <ServerOff size={18} />, title: say.planned ? 'Reiniciando el servidor' : 'Sin conexión con el servidor', text: say.planned ? 'Vuelve en un momento' : 'Reintentando', stay: true, urgent: !say.planned, go: () => {} });
        if (say?.kind === 'VOLVIO') { dismiss(ID); toast('Servidor en línea'); void qc.invalidateQueries(); }
        if (r !== 'CAIDO') {
          let seen: string | null = null; try { seen = localStorage.getItem(SEEN); } catch { /* sin almacenamiento */ }
          if (r.downFrom && r.downFrom !== seen) { const from = r.downFrom, to = r.startedAt, done = () => { try { localStorage.setItem(SEEN, from); } catch { /* idem */ } }; done(); notify({ id: 'corte', icon: <ServerOff size={18} />, title: 'El servidor estuvo sin funcionar', text: `De ${time(from)} a ${time(to)}`, stay: true, go: settings }); }
          if (r.windowsRestart && !windows) { windows = true; notify({ id: 'windows', icon: <MonitorCog size={18} />, title: 'Windows necesita reiniciarse', text: 'Tocá para elegir el momento', stay: true, go: settings }); }
        }
      }
    };
    const seen = () => { if (document.visibilityState === 'visible') void look(); };
    void look(); document.addEventListener('visibilitychange', seen);
    return () => { off = true; stop.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange', seen); };
  }, [qc, navigate]);
}
