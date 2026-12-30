import { previewing } from './preview.ts';

/** El panel queda guardado en el equipo: sin servidor abre igual, y lo pendiente sigue ahí. Los datos no se guardan. */
export function keepShell() {
  if (!import.meta.env.PROD || previewing || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  // Después de lo que se está viendo: bajar el resto no compite con la entrada.
  addEventListener('load', () => setTimeout(() => { navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) => r.active?.postMessage({ keep: true })).catch(() => undefined); }, 8_000), { once: true });
}
