import { useMemo } from 'react';
import { qr } from '../lib/qr.ts';

/** Siempre oscuro sobre blanco y con margen: así lo lee cualquier cámara. */
export function QrCode({ text, className }: { text: string; className?: string }) {
  const m = useMemo(() => qr(text), [text]);
  if (!m) return null;
  return <svg role="img" aria-label="Código QR para instalar la app" viewBox={`-4 -4 ${m.length + 8} ${m.length + 8}`} shapeRendering="crispEdges" className={className}><path fill="#fff" d={`M-4-4h${m.length + 8}v${m.length + 8}h-${m.length + 8}z`} /><path fill="#062F44" d={m.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')} /></svg>;
}
