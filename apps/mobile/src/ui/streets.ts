import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Trail } from '../domain/track.ts';
import type { Pt } from '../domain/track.ts';
import type { PointRow } from '../data/store.ts';
import { useApp } from './kit.tsx';

/** Con la app a la vista y internet, cada tanto se pregunta por qué calles fue lo nuevo. En el bolsillo no gasta nada. */
const EVERY_MS = 9_000, RETRY_MS = 45_000;
export interface Streets { lines: Pt[][]; spot: { lat: number; lon: number; via: Pt[] } | null }
export function useStreets(tripId: string | null, last: PointRow | null): Streets | null {
  const { rt } = useApp(), box = useRef<Trail | null>(null), [answers, bump] = useState(0), next = useRef(0), busy = useRef(false), shown = useRef(true), online = rt.recorder.phone.online !== false;
  if (box.current?.tripId !== tripId) { const cfg = rt.store.tracking(); box.current = tripId ? new Trail(tripId, { gapMs: cfg.gapS * 1000, maxAccuracyM: cfg.maxAccuracyM }) : null; next.current = 0; }
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const trail = box.current, seq = last?.seq ?? 0;
  const view = useMemo(() => { if (!trail) return null; trail.sync(last, () => rt.store.points(trail.tripId)); return { lines: trail.lines(), spot: last && trail.spot(last) }; }, [trail, seq, answers]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!trail || !online) return;
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const step = async () => {
      clearTimeout(timer);
      if (!alive || busy.current || AppState.currentState !== 'active') return;
      const ask = trail.ask(), wait = next.current - Date.now(); if (!ask) return;
      if (wait > 0) { timer = setTimeout(() => void step(), wait); return; }
      busy.current = true;
      try {
        const r = await rt.authed<{ ready: boolean; steps: Pt[][] }>('POST', '/geo/match', { points: ask.points });
        if (r.ready) trail.answer(ask, r.steps);
        // Un viaje largo se pide por partes, seguidas; andando, de a poco.
        next.current = Date.now() + (!r.ready ? RETRY_MS : trail.ask() ? 300 : EVERY_MS);
      } catch { next.current = Date.now() + RETRY_MS; /* queda de punto a punto y se vuelve a intentar */ }
      busy.current = false;
      // Aunque haya llegado otro punto mientras respondía: es lo que hace seguir con lo próximo.
      if (shown.current) bump((n) => n + 1);
    };
    void step();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void step(); });
    return () => { alive = false; clearTimeout(timer); sub.remove(); };
  }, [trail, seq, online, answers]); // eslint-disable-line react-hooks/exhaustive-deps
  return view;
}
