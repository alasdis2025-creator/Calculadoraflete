import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import { previewing } from '../lib/preview.ts';
import { mainScript } from '../lib/release.ts';
import { notify } from '../ui/toast.tsx';

const EVERY = 10 * 60_000;
/** Un panel que queda abierto días sigue con la versión vieja: avisa cuando hay otra. No recarga solo, para no cortar lo que se está haciendo. */
export function useFresh() {
  useEffect(() => {
    const mine = mainScript(document.documentElement.innerHTML);
    if (!mine || previewing) return;
    let last = Date.now(), told: string | null = null, off = false;
    const look = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < EVERY) return;
      last = Date.now();
      const now = await fetch('/', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then(mainScript, () => null);
      if (off || !now || now === mine || now === told) return;
      told = now;
      notify({ id: 'version', icon: <RefreshCw size={18} />, title: 'Hay una versión nueva', text: 'Tocá para actualizar', stay: true, go: () => location.reload() });
    };
    const timer = setInterval(() => void look(), 60_000), seen = () => void look();
    document.addEventListener('visibilitychange', seen);
    return () => { off = true; clearInterval(timer); document.removeEventListener('visibilitychange', seen); };
  }, []);
}
