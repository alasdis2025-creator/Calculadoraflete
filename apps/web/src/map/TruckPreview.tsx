import { useEffect, useRef, useState } from 'react';
import type { TruckArt } from './truck-preview.ts';
import type { TruckPreviewProps, TruckSize } from './types.ts';

const LABEL: Record<TruckSize, string> = { CHICO: 'Camión chico', GRANDE: 'Camión grande', ABIERTO: 'Camión abierto' };

let images: Record<TruckSize, TruckArt> | null = null;
let request: Promise<void> | null = null;
/** Una vez por sesión: se dibujan todos y quedan como imagen. three se baja recién acá. */
export const loadPreviews = () => (request ??= import('./truck-preview.ts').then(async (m) => { images = await m.renderPreviews(); }).catch((error: unknown) => { request = null; throw error; }));

function useArt(): 'ESPERA' | 'LISTA' | 'FALLA' {
  const [state, setState] = useState<'ESPERA' | 'LISTA' | 'FALLA'>(images ? 'LISTA' : 'ESPERA');
  useEffect(() => {
    if (images) return;
    let on = true;
    loadPreviews().then(() => { if (on) setState('LISTA'); }, (error: unknown) => { console.error('[mapa]', error); if (on) setState('FALLA'); });
    return () => { on = false; };
  }, []);
  return state;
}

/** Miniatura quieta (2:1). Sin WebGL queda el nombre. */
export function TruckPreview({ size, className }: TruckPreviewProps) {
  const state = useArt();
  if (state === 'LISTA' && images) return <img src={images[size].image} alt={LABEL[size]} width={480} height={240} draggable={false} className={className} style={{ aspectRatio: '2 / 1', objectFit: 'contain', height: 'auto' }} />;
  return <span role="img" aria-label={LABEL[size]} className={className} style={{ display: 'grid', placeItems: 'center', aspectRatio: '2 / 1', fontSize: 12 }}>{state === 'FALLA' ? LABEL[size] : null}</span>;
}

/** El camión de frente, para usar de ícono. */
export function TruckFront({ size = 'GRANDE', className }: { size?: TruckSize; className?: string }) {
  const ready = useArt() === 'LISTA' && images;
  return ready ? <img src={ready[size].front} alt="" width={300} height={240} draggable={false} className={className} /> : <span aria-hidden className={className} />;
}

const ENTER_MS = 1100, ENTER_M = 7;
/**
 * El camión de la ficha: entra rodando y, si está en movimiento, sigue andando con la calle pasando al lado. Son cuadros ya
 * dibujados: no abre otro contexto WebGL. Quieto, no pide cuadros. `speedMps`: 0 si está detenido.
 */
export function TruckLive({ size, speedMps, off = false, className }: TruckPreviewProps & { speedMps: number; off?: boolean }) {
  const state = useArt(), canvas = useRef<HTMLCanvasElement>(null), born = useRef<number | null>(null), travelled = useRef(0);
  // A velocidad real la rueda parecería girar para atrás: se muestra más lenta, en proporción.
  const pace = speedMps > 0 ? 3 + Math.min(3, speedMps * 0.12) : 0;
  useEffect(() => {
    const art = images?.[size], pen = canvas.current?.getContext('2d');
    if (state !== 'LISTA' || !art || !pen) return;
    const [w, h] = [art.strip.height * 2, art.strip.height], frames = art.strip.width / w, { from, to, perMeter } = art.road, scale = Math.hypot(...perMeter);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fade = pen.createLinearGradient(...from, ...to);
    const road = getComputedStyle(canvas.current!).getPropertyValue('--road') || '11, 74, 107';
    for (const [at, a] of [[0, 0], [0.25, 0.32], [0.75, 0.32], [1, 0]] as const) fade.addColorStop(at, `rgba(${road}, ${a})`);
    let id = 0, last: number | null = null;
    const draw = (now: number) => {
      born.current ??= now;
      const k = still ? 1 : Math.min(1, (now - born.current) / ENTER_MS), back = ENTER_M * (1 - k) ** 3;
      travelled.current += last === null || still ? 0 : (pace * Math.min(100, now - last)) / 1000;
      last = now;
      const rolled = (travelled.current - back) / art.wheelR / ((2 * Math.PI) / 5), frame = Math.floor((((rolled % 1) + 1) % 1) * frames) % frames;
      pen.clearRect(0, 0, w, h);
      if (pace > 0) {
        pen.globalAlpha = k;
        pen.strokeStyle = fade; pen.lineWidth = 3.5; pen.lineCap = 'round';
        pen.setLineDash([1.5 * scale, 1.7 * scale]);
        pen.lineDashOffset = (travelled.current % 3.2) * scale;
        pen.beginPath(); pen.moveTo(...from); pen.lineTo(...to); pen.stroke();
      }
      pen.globalAlpha = Math.min(1, k * 2.2);
      const bob = pace > 0 && !still ? Math.sin(now / 150) * 0.7 : 0;
      pen.drawImage(art.strip, frame * w, 0, w, h, -back * perMeter[0], -back * perMeter[1] + bob, w, h);
      if (!still && (k < 1 || pace > 0)) id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [state, size, pace]);
  if (state === 'LISTA' && images) return <canvas ref={canvas} role="img" aria-label={LABEL[size]} width={480} height={240} className={className} style={{ aspectRatio: '2 / 1', filter: off ? 'grayscale(.85) opacity(.7)' : undefined }} />;
  return <span role="img" aria-label={LABEL[size]} className={className} style={{ display: 'grid', placeItems: 'center', aspectRatio: '2 / 1', fontSize: 12 }}>{state === 'FALLA' ? LABEL[size] : null}</span>;
}
