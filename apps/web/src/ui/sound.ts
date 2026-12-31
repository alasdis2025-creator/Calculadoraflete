// Sonidos cortos del sistema. Se arman en el momento, sin archivos: andan también sin conexión.
import { useSyncExternalStore } from 'react';
import { ON_ROAD, SOUNDS, type Sound } from '@alas/core/sounds';
import { previewing } from '../lib/preview.ts';

/** Un tono por sección: el mismo toque, un poco más arriba o más abajo. */
const PLACE: Record<string, number> = { '/': 1, '/viajes': 1.122, '/reportes': 1.189, '/liquidaciones': 1.26, '/alertas': 1.335, '/auditoria': 1.414, '/vista-movil': 1.498, '/ajustes': 0.891 };
export const pitchOf = (path: string) => PLACE[`/${path.split('/')[1] ?? ''}`] ?? 1;

const KEY = 'alas-fleet-sonido', listeners = new Set<() => void>();
let on = true, driving = false, ctx: AudioContext | null = null, out: GainNode | null = null, rest: ReturnType<typeof setTimeout> | undefined, last = 0, tapped = -1e9; const heard = new Map<Sound, number>();
try { on = localStorage.getItem(KEY) !== 'no'; } catch { /* sin almacenamiento */ }
export const useSound = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => on);
export function setSound(v: boolean): void {
  on = v; try { if (v) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'no'); } catch { /* sin almacenamiento */ }
  listeners.forEach((f) => f()); if (v) { wake(); play('prender'); }
}
export const soundDriving = (v: boolean) => { driving = v; };

/** El navegador solo deja sonar después de un toque. */
function wake(): void {
  if (!on || previewing || typeof AudioContext === 'undefined') return;
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' }); out = ctx.createGain(); out.gain.value = 0.5;
    // Les saca el filo: quedan redondos aun en parlantes chicos.
    const soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 3_200; out.connect(soft).connect(ctx.destination);
  }
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  clearTimeout(rest); rest = setTimeout(() => { void ctx?.suspend().catch(() => undefined); }, 5_000); // quieto no gasta batería
}
export function play(name: Sound, pitch = 1): void {
  if (!on || previewing || !ctx || !out || (driving && !ON_ROAD.includes(name)) || (document.hidden && name !== 'urgente')) return;
  const now = performance.now(); if (now - (name === 'tocar' ? last : heard.get(name) ?? -1e9) < (name === 'tocar' ? 90 : 900)) return; last = now; heard.set(name, now);
  wake();
  const from = ctx.currentTime + 0.005;
  for (const [hz, at, len, vol] of SOUNDS[name]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = from + at;
    o.type = name === 'urgente' ? 'triangle' : 'sine'; o.frequency.value = hz * pitch;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02); o.onended = () => g.disconnect();
  }
}

/** Algo salió mal en respuesta a lo que se tocó. Lo que falla solo, por detrás, no suena. */
export const fail = () => { if (performance.now() - tapped < 15_000) play('error'); };

/** Un solo lugar para todos los botones: nadie tiene que acordarse de ponerle sonido al suyo. */
export function listenTaps(): () => void {
  const down = () => wake(), click = (e: Event) => {
    if (!e.isTrusted) return;
    tapped = performance.now();
    const el = (e.target as Element | null)?.closest?.('button, a[href], summary, [role=tab], [role=option], input[type=checkbox], input[type=radio]');
    if (!el || el.matches(':disabled')) return;
    if (el.getAttribute('role') === 'switch') play(el.getAttribute('aria-checked') === 'true' ? 'apagar' : 'prender');
    else play('tocar', el instanceof HTMLAnchorElement && el.origin === location.origin ? pitchOf(el.pathname) : 1);
  };
  addEventListener('pointerdown', down, { capture: true, passive: true }); addEventListener('keydown', down, true); addEventListener('click', click, true);
  return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', down, true); removeEventListener('click', click, true); };
}
