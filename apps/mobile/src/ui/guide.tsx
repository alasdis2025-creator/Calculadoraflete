import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, Text, View } from 'react-native';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { guideColor } from '@alas/core/guide';
import type { RoutePath } from '@alas/core/guide';
import { Follower } from '../domain/follower.ts';
import type { GuideView, Saved } from '../domain/follower.ts';
import { fmtDuration, fmtKm } from '../domain/format.ts';
import type { PointRow } from '../data/store.ts';
import { useApp, useTheme } from './kit.tsx';

/** Quien pidió menos movimiento en el teléfono ve todo en su lugar, sin animación. */
export function useStill(): boolean {
  const [still, set] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (alive) set(v); }, () => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set);
    return () => { alive = false; sub.remove(); };
  }, []);
  return still;
}

const KEY = 'trayecto', KEY_M = 'trayecto_m';
/** Trayecto del viaje en curso. Se pide con internet y queda guardado: sin señal se sigue viendo. */
export function useGuide(tripId: string, to: { lat: number; lon: number } | null, last: PointRow | null): GuideView | null {
  const { rt } = useApp(), [, bump] = useState(0), box = useRef<Follower | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const target = to ? `${tripId} ${to.lat} ${to.lon}` : null;
  if (box.current?.target !== target) {
    const saved = target ? rt.store.get<{ target: string; path: RoutePath }>(KEY) : null;
    box.current = target ? new Follower(target, saved?.target === target ? { path: saved.path, m: rt.store.get<number>(KEY_M) ?? 0 } satisfies Saved : null) : null;
  }
  const f = box.current, seq = last?.seq ?? 0, online = rt.recorder.phone.online !== false;
  const ask = async (p: PointRow) => {
    const heading = rt.recorder.lastFix?.headingDeg ?? null, moving = (p.speed_mps ?? 0) > 2; f!.asking(Date.now());
    try {
      const r = await rt.authed<{ ready: boolean; path: RoutePath | null }>('GET', `/geo/route?from=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&to=${to!.lat.toFixed(6)},${to!.lon.toFixed(6)}${moving && heading !== null ? `&heading=${Math.round(heading) % 360}` : ''}`);
      if (f!.answered(r)) { rt.store.set(KEY, { target: f!.target, path: r.path }); rt.store.set(KEY_M, 0); }
    } catch { f!.failed(); /* queda el que había y se vuelve a intentar */ }
    if (alive.current) bump((n) => n + 1);
  };
  useEffect(() => {
    if (!f || !last) return;
    const before = f.metres, need = f.step({ lat: last.lat, lon: last.lon, accuracyM: last.accuracy_m }, Date.now());
    if (f.metres !== before) { rt.store.set(KEY_M, f.metres); bump((n) => n + 1); }
    if (need && online) void ask(last);
  }, [f, seq]); // eslint-disable-line react-hooks/exhaustive-deps
  // Camión parado y sin trayecto todavía: no llegan posiciones nuevas que lo vuelvan a pedir.
  useEffect(() => {
    if (!f || !last || !online) return;
    if (f.wants(Date.now())) void ask(last);
    const t = setInterval(() => { if (f.wants(Date.now())) void ask(last); }, 10_000);
    return () => clearInterval(t);
  }, [f, seq, online]); // eslint-disable-line react-hooks/exhaustive-deps
  return f?.view() ?? null;
}

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const, EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const lineOf = (line: [number, number][]): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
/** La línea celeste de lo que falta. Una nueva se dibuja desde el camión hasta el destino; si reemplaza a otra, la anterior primero se desvanece. */
export function GuideLine({ guide, night, still }: { guide: GuideView | null; night: boolean; still: boolean }) {
  const [shown, setShown] = useState<GuideView | null>(null), [pen, setPen] = useState({ k: 0, o: 1 }), drawn = useRef<string | null>(null), latest = useRef(guide);
  latest.current = guide;
  const key = guide?.key ?? null;
  useEffect(() => {
    if (key === drawn.current) { if (still) { setShown(latest.current); setPen({ k: 1, o: 1 }); } return; }
    const had = drawn.current !== null; drawn.current = key;
    const swap = (k: number) => { setShown(latest.current); setPen({ k, o: 1 }); };
    if (still) { swap(1); return; }
    // De a 30 cuadros por segundo y solo mientras dura el dibujo: después no gasta nada.
    let frame = 0, swapped = false, painted = 0; const t0 = Date.now(), fade = had ? 300 : 0, wait = had ? 0 : 700, draw = 1800;
    const tick = () => {
      const t = Date.now() - t0;
      if (t < fade) { if (t - painted >= 32) { painted = t; setPen({ k: 1, o: 1 - t / fade }); } frame = requestAnimationFrame(tick); return; }
      if (!swapped) { swapped = true; swap(0); }
      const x = Math.min(1, Math.max(0, (t - fade - wait) / draw));
      if (x < 1) { if (t - painted >= 32) { painted = t; setPen({ k: x <= 0 ? 0 : 2 ** (9 * (x - 1)), o: 1 }); } frame = requestAnimationFrame(tick); } else setPen({ k: 1, o: 1 });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, still]);
  // Mientras se desvanece el anterior se sigue mostrando ese; después, siempre lo último que falta.
  const view = shown && guide && shown.key === guide.key ? guide : shown;
  const data = view && view.line.length > 1 ? view : null, geo = useRef<{ of: GuideView | null; json: GeoJSON.GeoJSON }>({ of: null, json: EMPTY });
  if (geo.current.of !== data) geo.current = { of: data, json: data ? lineOf(data.line) : EMPTY };
  const color = (edge: boolean) => guideColor(pen.k, night, edge) as any;
  return (
    <GeoJSONSource id="trayecto" lineMetrics data={geo.current.json}>
      <Layer id="trayecto-borde" type="line" layout={ROUND} paint={{ 'line-gradient': color(true), 'line-opacity': pen.o, 'line-width': 11 }} />
      <Layer id="trayecto-linea" type="line" layout={ROUND} paint={{ 'line-gradient': color(false), 'line-opacity': pen.o, 'line-width': 7 }} />
    </GeoJSONSource>
  );
}

/** El número corre hasta el valor nuevo en vez de saltar. */
function useCount(value: number, still: boolean): number {
  const [n, set] = useState(still ? value : value * 1.25), now = useRef(n); now.current = n;
  useEffect(() => {
    if (still) { set(value); return; }
    const from = now.current, t0 = Date.now(); let frame = 0;
    const tick = () => { const x = Math.min(1, (Date.now() - t0) / 700); set(from + (value - from) * (1 - (1 - x) ** 3)); if (x < 1) frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [value, still]);
  return n;
}
/** Lo que falta para llegar. El tiempo es estimado: no conoce el tránsito. Al tocarlo se ve el trayecto entero. */
export function GuidePill({ guide, still, onPress }: { guide: GuideView; still: boolean; onPress: () => void }) {
  const c = useTheme(), v = useRef(new Animated.Value(still ? 1 : 0)).current, m = useCount(guide.leftM, still), s = useCount(guide.leftS, still);
  useEffect(() => { if (still) v.setValue(1); else Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true }).start(); }, [v, still]);
  return (
    <Animated.View style={{ alignSelf: 'center', opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }] }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Falta recorrer ${fmtKm(guide.leftM)}, tiempo estimado ${fmtDuration(guide.leftS * 1000)}. Ver el trayecto entero`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 18, minHeight: 64, paddingHorizontal: 24, paddingVertical: 8, borderRadius: 32, backgroundColor: c.card, elevation: 6, shadowColor: '#0B3A55', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
        {([['Falta recorrer', fmtKm(Math.max(0, m)), c.link], ['Tiempo estimado', fmtDuration(Math.max(60_000, Math.round(s / 60) * 60_000)), c.text]] as const).map(([label, value, color]) => (
          <View key={label} style={{ flexShrink: 1 }}><Text numberOfLines={1} style={{ color: c.soft, fontSize: 14 }}>{label}</Text><Text numberOfLines={1} adjustsFontSizeToFit style={{ color, fontSize: 21, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{value}</Text></View>))}
      </Pressable>
    </Animated.View>
  );
}
