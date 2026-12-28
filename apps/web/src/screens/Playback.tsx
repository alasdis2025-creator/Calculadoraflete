import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { dateTime, km, speed, timeS } from '../lib/format.ts';
import { buildTimeline, positionAt, timeAt } from '../lib/playback.ts';
import type { Track, TripStop } from '../lib/types.ts';
import { IconButton } from '../ui/kit.tsx';

const SPEEDS = [30, 60, 120, 300];
/** Reproductor del recorrido. `jump` lleva a la hora de una parada; `onAt` avisa qué punto se está mostrando. */
export function Playback({ track, stops, jump, onAt }: { track: Track; stops: TripStop[]; jump: { iso: string; n: number } | null; onAt: (index: number | null) => void }) {
  const tl = useMemo(() => buildTimeline(track.points), [track]);
  const [t, setT] = useState<number | null>(null), [playing, setPlaying] = useState(false), [rate, setRate] = useState(60);
  const clock = useRef(0);
  const pos = t === null ? null : positionAt(tl, t), index = pos === null ? null : tl.idx[pos] ?? null, point = index === null ? null : track.points[index] ?? null;
  const go = (v: number) => { clock.current = v; setT(v); };
  useEffect(() => { onAt(index); }, [index, onAt]);
  useEffect(() => { if (jump) { setPlaying(false); go(timeAt(tl, track.points, jump.iso)); } }, [jump]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), drawn = 0;
    const step = (now: number) => {
      clock.current = Math.min(tl.total, clock.current + ((now - last) / 1000) * rate);
      last = now;
      // 20 cuadros por segundo alcanzan para el marcador y dejan aire al mapa.
      if (now - drawn > 50 || clock.current >= tl.total) { drawn = now; setT(clock.current); }
      if (clock.current >= tl.total) { setPlaying(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, tl]);
  if (tl.idx.length < 2) return <p className="px-4 py-3 text-body text-ink-500">Pocas ubicaciones para reproducir</p>;
  const pct = (v: number) => `${tl.total ? (v / tl.total) * 100 : 0}%`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
      <IconButton label={playing ? 'Pausar' : 'Reproducir recorrido'} pressed onClick={() => { if (!playing && (t === null || clock.current >= tl.total)) go(0); setPlaying(!playing); }}>{playing ? <Pause size={17} aria-hidden /> : <Play size={17} aria-hidden />}</IconButton>
      <div className="relative min-w-40 flex-1">
        <input type="range" className="range block" aria-label="Momento del recorrido" aria-valuetext={point ? timeS(point.t) : 'Recorrido completo'} min={0} max={Math.max(1, Math.round(tl.total))} step={1} value={Math.round(t ?? 0)} style={{ '--k': pct(t ?? 0) } as React.CSSProperties} onChange={(e) => { setPlaying(false); go(Number(e.target.value)); }} />
        {stops.map((s) => <i key={s.id} aria-hidden className="pointer-events-none absolute top-[17px] h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-amber-500" style={{ left: pct(timeAt(tl, track.points, s.startedAt)) }} />)}
      </div>
      <p className="w-60 text-meta tabular-nums text-ink-700">{point ? <><b>{dateTime(point.t)}</b> · {speed(point.speedMps)} · {km(point.cumM)}</> : 'Recorrido completo'}</p>
      <select aria-label="Velocidad de reproducción" value={rate} onChange={(e) => setRate(Number(e.target.value))} className="h-8 rounded-lg bg-white px-1.5 text-meta font-semibold ring-1 ring-ink-300">{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select>
      <IconButton label="Ver el recorrido completo" disabled={t === null} onClick={() => { setPlaying(false); clock.current = 0; setT(null); }}><RotateCcw size={16} aria-hidden /></IconButton>
    </div>
  );
}
