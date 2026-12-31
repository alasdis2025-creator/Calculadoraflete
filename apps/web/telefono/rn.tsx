// Lo que la app usa de react-native, dibujado con HTML para Vista móvil.
import { phone } from './gps.ts';
import { createElement as h, forwardRef, useEffect, useLayoutEffect, useRef, useState } from 'react';
const UNITLESS = new Set(['opacity','flex','flexGrow','flexShrink','fontWeight','zIndex','lineHeightRatio']);
export const flat = (s: any): any => (Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : s || {});
const num = (x: any): any => (x && x.__v ? x.get() : x);
export function css(st: any) {
  const o: any = {}, s = flat(st);
  for (const [k, raw] of Object.entries<any>(s)) {
    const v = num(raw); if (v == null) continue;
    if (k === 'transform') { o.transform = v.map((t: any) => Object.entries<any>(t).map(([a, b]) => { const n = num(b); return `${a}(${typeof n === 'number' && a.startsWith('translate') ? n + 'px' : n})`; }).join(' ')).join(' '); continue; }
    if (k === 'paddingHorizontal') { o.paddingLeft ??= v + 'px'; o.paddingRight ??= v + 'px'; continue; } if (k === 'paddingVertical') { o.paddingTop ??= v + 'px'; o.paddingBottom ??= v + 'px'; continue; }
    if (k === 'marginHorizontal') { o.marginLeft = o.marginRight = v + 'px'; continue; } if (k === 'marginVertical') { o.marginTop = o.marginBottom = v + 'px'; continue; }
    if (k === 'fontVariant') { o.fontVariantNumeric = v.join(' '); continue; } if (/^(elevation|shadow|tintColor|textAlignVertical|resizeMode)/.test(k)) continue;
    if (k === 'flex') { o.flex = v === 1 ? '1 1 0%' : v; continue; }
    if (k === 'lineHeight') { o.lineHeight = v + 'px'; continue; }
    o[k] = typeof v === 'number' && !UNITLESS.has(k) ? v + 'px' : v;
  }
  if (s.borderWidth || s.borderBottomWidth || s.borderTopWidth) o.borderStyle = 'solid', o.borderWidth ??= 0;
  if (s.paddingLeft != null) o.paddingLeft = s.paddingLeft + 'px'; if (s.paddingRight != null) o.paddingRight = s.paddingRight + 'px'; if (s.paddingTop != null) o.paddingTop = s.paddingTop + 'px'; if (s.paddingBottom != null) o.paddingBottom = s.paddingBottom + 'px';
  if (o.borderBottomWidth != null && s.borderWidth == null) o.borderWidth = `${s.borderTopWidth ?? 0}px 0 ${s.borderBottomWidth ?? 0}px 0`, delete o.borderBottomWidth, delete o.borderTopWidth;
  return o;
}
const BASE: any = { display: 'flex', flexDirection: 'column', position: 'relative', boxSizing: 'border-box', minWidth: 0, minHeight: 0, flexShrink: 0, alignItems: 'stretch', borderWidth: 0 };
const aria = (p: any) => ({ role: p.accessibilityRole && p.accessibilityRole !== 'none' ? ({ header: 'heading', adjustable: 'slider' } as any)[p.accessibilityRole] ?? p.accessibilityRole : undefined, 'aria-label': p.accessibilityLabel });
const Box = ({ tag = 'div', style, children, onLayout, base = BASE, pointerEvents, innerRef, ...p }: any) => {
  const r = useRef<any>(null), seen = useRef('');
  useLayoutEffect(() => { if (!onLayout || !r.current) return; const f = () => { const e = r.current; if (!e) return; const k = `${e.offsetWidth}x${e.offsetHeight}`; if (k !== seen.current) { seen.current = k; onLayout({ nativeEvent: { layout: { width: e.offsetWidth, height: e.offsetHeight, x: e.offsetLeft, y: e.offsetTop } } }); } }; f(); const o = new ResizeObserver(f); o.observe(r.current); return () => o.disconnect(); });
  const pe = pointerEvents === 'none' ? 'none' : pointerEvents === 'box-none' ? 'none' : 'auto';
  const st = { ...base, pointerEvents: pe, ...css(style) };
  return h(tag, { ref: (e: any) => { r.current = e; if (innerRef) innerRef.current = e; }, style: st, ...aria(p), onClick: p.onClick, onPointerDown: p.onPointerDown, onPointerUp: p.onPointerUp, onPointerLeave: p.onPointerLeave, 'aria-disabled': p.disabled || undefined }, children);
};
export const View = (p: any) => h(Box, p);
export const Text = ({ numberOfLines, adjustsFontSizeToFit, style, ...p }: any) => h(Box, { ...p, base: { fontFamily: 'Roboto, "Segoe UI", sans-serif', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', minWidth: 0, fontSize: '14px', ...(numberOfLines === 1 ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } : {}) }, style });
export const Image = ({ source, style, tintColor }: any) => { const s = flat(style); return tintColor ? h('div', { style: { flexShrink: 0, ...css(s), backgroundColor: tintColor, WebkitMask: `url(${source}) center/contain no-repeat` } }) : h('img', { src: source, style: { flexShrink: 0, objectFit: 'contain', ...css(s) } }); };
export const Pressable = ({ onPress, onPressIn, onPressOut, disabled, style, children, ...p }: any) => { const [pressed, set] = useState(false); return h(Box, { ...p, disabled, style: typeof style === 'function' ? style({ pressed }) : style, onClick: disabled ? undefined : (e: any) => { e.stopPropagation(); onPress?.(); }, onPointerDown: disabled ? undefined : () => { set(true); onPressIn?.(); }, onPointerUp: () => { set(false); onPressOut?.(); }, onPointerLeave: () => { if (pressed) { set(false); onPressOut?.(); } } }, children); };
export const ScrollView = ({ ref, horizontal, contentContainerStyle, style, children, ...p }: any) => { const r = useRef<any>(null);
  // Con el ratón no se arrastra: la rueda corre la fila de costado.
  useEffect(() => { const e = r.current; if (!horizontal || !e) return; const f = (w: WheelEvent) => { if (!w.deltaX) { e.scrollLeft += w.deltaY; w.preventDefault(); } }; e.addEventListener('wheel', f, { passive: false }); return () => e.removeEventListener('wheel', f); }, [horizontal]);
  if (ref) ref.current = { scrollTo: ({ x = 0, y = 0 }: any) => r.current?.scrollTo({ left: x, top: y, behavior: 'smooth' }) }; return h(Box, { ...p, innerRef: r, style: [horizontal ? { overflowX: 'auto', overflowY: 'hidden', flexDirection: 'row' } : { overflowY: 'auto', overflowX: 'hidden', flex: 1 }, style] }, h(Box, { style: [horizontal ? { flexDirection: 'row' } : {}, contentContainerStyle] }, children)); };
export const KeyboardAvoidingView = View;
export const TextInput = forwardRef(({ style, value, onChangeText, multiline, placeholder, placeholderTextColor, secureTextEntry, onFocus, onBlur, ...p }: any, ref: any) => h(multiline ? 'textarea' : 'input', { ref, value, placeholder, type: secureTextEntry ? 'password' : 'text', onChange: (e: any) => onChangeText?.(e.target.value), onFocus: () => onFocus?.({}), onBlur: () => onBlur?.({}), 'aria-label': p.accessibilityLabel, style: { border: 0, outline: 0, background: 'transparent', fontFamily: 'Roboto, "Segoe UI"', minWidth: 0, boxSizing: 'border-box', width: '100%', ...css(style) } }));
export const ActivityIndicator = ({ color }: any) => h('div', { style: { width: 20, height: 20, borderRadius: 10, border: `3px solid ${color}`, borderTopColor: 'transparent', animation: 'gira 1s linear infinite' } });
export const StyleSheet = { create: (x: any) => x, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } };
export const Platform = { OS: 'android', select: (o: any) => o.android };
export const useColorScheme = () => 'light';
export const useWindowDimensions = () => ({ width: innerWidth, height: innerHeight });
export const Dimensions = { get: () => ({ width: innerWidth, height: innerHeight }) };
const sub = { remove() {} };
export const AppState = { currentState: 'active', addEventListener: () => sub };
const backs: (() => boolean)[] = [];
export const BackHandler = { addEventListener: (_: string, f: () => boolean) => { backs.push(f); return { remove() { const i = backs.indexOf(f); if (i >= 0) backs.splice(i, 1); } }; } };
export const Keyboard = { dismiss() {}, addListener: () => sub };
export const Vibration = { vibrate: () => {} };
export const Linking = { sendIntent: async () => { phone.saver = false; }, openSettings: async () => {}, openURL: async () => {} };
export const AccessibilityInfo = { isReduceMotionEnabled: async () => matchMedia('(prefers-reduced-motion: reduce)').matches, addEventListener: () => sub };
export const Alert = { alert(title: string, message?: string, buttons: any[] = [{ text: 'Entendido' }], o?: any) {
  const d = document.createElement('dialog'), row = document.createElement('div'), name = document.createElement('b'); let used = false;
  d.className = 'aviso'; name.textContent = title; d.append(name, message ?? '', row);
  for (const x of buttons) { const b = document.createElement('button'); b.textContent = x.text; b.onclick = () => { used = true; d.close(); x.onPress?.(); }; row.append(b); }
  d.onclose = () => { d.remove(); if (!used) o?.onDismiss?.(); }; document.body.append(d); d.showModal();
} };
// ── Animated ──
const lerp = (cfg: any, x: number) => { const { inputRange: i, outputRange: o } = cfg; let k = 1; while (k < i.length - 1 && x > i[k]) k++; let t = (x - i[k - 1]) / (i[k] - i[k - 1]); if (cfg.extrapolate === 'clamp') t = Math.max(0, Math.min(1, t)); if (typeof o[0] === 'string') { const u = o[0].replace(/[-\d.]+/, ''); return parseFloat(o[k - 1]) + (parseFloat(o[k]) - parseFloat(o[k - 1])) * t + u; } return o[k - 1] + (o[k] - o[k - 1]) * t; };
const node = (get: () => any, root: any): any => ({ __v: true, get, root, interpolate: (c: any) => node(() => lerp(c, get()), root) });
class Value { __v = true; v: number; root = this; subs = new Set<() => void>(); anim: any = null; constructor(v: number) { this.v = v; } get() { return this.v; } setValue(v: number) { this.anim?.stop(true); this.put(v); } put(v: number) { this.v = v; this.subs.forEach((f) => f()); } interpolate(c: any) { return node(() => lerp(c, this.v), this); } }
const run = (val: Value, ms: number, delay: number, at: (k: number, from: number) => number) => { let raf = 0, done: any; const a = { start(cb?: any) { done = cb; val.anim?.stop(true); val.anim = a; const from = val.v, t0 = performance.now() + delay; const f = (n: number) => { const k = ms ? Math.min(1, (n - t0) / ms) : 1; if (k >= 0) val.put(at(k, from)); if (k < 1) raf = requestAnimationFrame(f); else { val.anim = null; const d = done; done = null; d?.({ finished: true }); } }; raf = requestAnimationFrame(f); }, stop() { cancelAnimationFrame(raf); const d = done; done = null; d?.({ finished: false }); } }; return a; };
const spr = (x: number, b: number) => (x >= 1 ? 1 : 1 - Math.exp(-6 * x) * Math.cos(x * (4 + b * 0.5)));
const seq = (l: any[]) => { let on = false, cur: any; return { start(cb?: any) { on = true; const n = (i: number) => { if (!on) return; if (i >= l.length) return cb?.({ finished: true }); cur = l[i]; cur.start((r: any) => { if (r.finished) n(i + 1); }); }; n(0); }, stop() { on = false; cur?.stop(); } }; };
const AView = ({ style, ...p }: any) => { const [, r] = useState(0); useEffect(() => { const roots = new Set<Value>(), look = (x: any) => { if (!x || typeof x !== 'object') return; if (x.__v) { roots.add(x.root); return; } Object.values(x).forEach(look); }; look(flat(style)); const f = () => r((n) => n + 1); roots.forEach((v) => v.subs.add(f)); return () => roots.forEach((v) => v.subs.delete(f)); }); return h(View, { ...p, style }); };
export const Animated: any = { Value, View: AView, timing: (v: Value, c: any) => run(v, c.duration ?? 500, c.delay ?? 0, (k, f) => f + (c.toValue - f) * (c.easing ?? ((x: number) => x))(k)), spring: (v: Value, c: any) => run(v, 520, c.delay ?? 0, (k, f) => f + (c.toValue - f) * spr(k, c.bounciness ?? 8)), sequence: seq, delay: (ms: number) => run(new Value(0), ms, 0, () => 0), loop: (a: any) => { let on = false; return { start() { on = true; const v = () => { if (on) a.start((r: any) => { if (r.finished) v(); }); }; v(); }, stop() { on = false; a.stop(); } }; } };
// En un bucle cada vuelta empieza desde cero, como en el teléfono.
Animated.parallel = (l: any[]) => ({ start(cb?: any) { let n = l.length; l.forEach((a) => a.start(() => { if (!--n) cb?.({ finished: true }); })); }, stop() { l.forEach((a) => a.stop()); } });
const t0 = Animated.timing; Animated.timing = (v: Value, c: any) => { const from0 = v.v; const a = t0(v, c), s = a.start; let n = 0; a.start = (cb: any) => { if (n++) v.v = from0; s(cb); }; return a; };
export const Easing: any = { linear: (x: number) => x, quad: (x: number) => x * x, cubic: (x: number) => x ** 3, out: (f: any) => (x: number) => 1 - f(1 - x), in: (f: any) => f, inOut: (f: any) => (x: number) => (x < 0.5 ? f(2 * x) / 2 : 1 - f(2 - 2 * x) / 2), back: (s = 1.7) => (x: number) => x * x * ((s + 1) * x - s) };
