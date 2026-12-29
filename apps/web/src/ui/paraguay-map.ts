import { drawPin, PIN } from '../map/home-pin.ts';
import { PARAGUAY_RING } from '../map/paraguay.ts';
import { cover } from './entry.ts';
import { gsap, reduced } from './motion.tsx';
import { DETAIL, DETAIL_SCALE } from './paraguay-detail.ts';

/**
 * Fondo del ingreso: el mismo mapa que se abre después (contorno, departamentos, rutas, ríos y ciudades, con sus colores),
 * ALAS en su lugar y unos arcos que salen de ahí. Los arcos son un adorno: no son viajes.
 */
export interface P { x: number; y: number }
const FULL = Math.PI * 2;
/** La misma proyección que el mapa del panel. */
const north = (lat: number) => (-Math.asinh(Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI;
const frame = (() => {
  const xs = PARAGUAY_RING.map((p) => p[0]), ys = PARAGUAY_RING.map((p) => north(p[1])), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  return { x: x0 + w / 2, y: y0 + h / 2, k: 1 / Math.max(w, h) };
})();
/** Al plano de la pieza: el país entra en un cuadrado de lado 1 con el centro en 0. */
const flat = (lon: number, lat: number): P => ({ x: (lon - frame.x) * frame.k, y: (north(lat) - frame.y) * frame.k });
export const outline: P[] = PARAGUAY_RING.map(([lon, lat]) => flat(lon, lat));
export function inside(p: P): boolean {
  let on = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!, b = outline[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}
/** Centro de la figura: ese punto se ubica en la pantalla. */
export const middle: P = (() => {
  let s = 0, x = 0, y = 0;
  outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]!, c = a.x * b.y - b.x * a.y; s += c; x += (a.x + b.x) * c; y += (a.y + b.y) * c; });
  return { x: x / (3 * s), y: y / (3 * s) };
})();
/** ALAS S.A., en Luque: la misma ubicación que usa el sistema. */
export const ALAS = { lat: -25.28328, lon: -57.52729 };
/** Con este zoom abre el mapa del panel al ingresar. */
export const ARRIVE_ZOOM = 10.5;
export const hub: P = flat(ALAS.lon, ALAS.lat);
/** Ciudades con nombre. `side`: de qué lado va, para que no se pisen; `phone`: también en pantallas chicas. */
interface Town { name: string; at: P; side: 'left' | 'right' | 'up' | 'down'; phone?: boolean }
export const towns: Town[] = ([
  ['Asunción', -57.63, -25.28, 'left', true], ['Ciudad del Este', -54.62, -25.52, 'left', true], ['Encarnación', -55.87, -27.34, 'left', true], ['Concepción', -57.44, -23.41, 'left', true],
  ['Pedro Juan Caballero', -55.74, -22.55, 'left'], ['Filadelfia', -60.04, -22.35, 'down', true], ['Coronel Oviedo', -56.44, -25.45, 'up'], ['Pilar', -58.3, -26.86, 'right'], ['Salto del Guairá', -54.31, -24.06, 'left'], ['Villarrica', -56.45, -25.78, 'down'],
] as const).map(([name, lon, lat, side, phone]) => ({ name, at: flat(lon, lat), side, phone: phone === true }));
/** Ciudades a las que van los puntos. Las cinco primeras son con las que abre: repartidas por el país. */
export const spots: P[] = ([
  [-60.04, -22.35], [-55.74, -22.55], [-54.62, -25.52], [-55.87, -27.34], [-57.44, -23.41],
  [-56.45, -25.78], [-57.87, -21.04], [-58.3, -26.86], [-56.51, -22.12], [-55.65, -24.12], [-55.94, -26.11], [-56.44, -25.45], [-57.15, -26.67], [-57.08, -24.09], [-58.8, -23.49], [-54.31, -24.06], [-54.68, -25.98],
  [-60.6, -22.03], [-61.52, -21.35], [-58.17, -20.23], [-56.02, -25.47], [-56.84, -27.39], [-56.54, -22.97], [-57.95, -22.16], [-55.7, -25.37], [-57.03, -26.89], [-59.66, -23.03], [-55.09, -25.8], [-57.29, -22.25], [-55.64, -27.07],
] as const).map(([lon, lat]) => flat(lon, lat));
export const ends = spots.slice(0, 5);
/** El próximo lugar: ninguno de los últimos, y separado de los que están a la vista. */
export function nextSpot(busy: P[], recent: P[], random = Math.random): P {
  const angle = (p: P) => Math.atan2(p.y - hub.y, p.x - hub.x), apart = (a: P, b: P) => { const d = Math.abs(angle(a) - angle(b)); return Math.min(d, FULL - d); };
  const free = spots.filter((p) => !recent.includes(p)), clear = free.filter((p) => busy.every((b) => Math.hypot(p.x - b.x, p.y - b.y) > 0.17 && apart(p, b) > 0.3));
  const from = clear.length ? clear : free;
  return from[Math.floor(random() * from.length)]!;
}

/** Los colores del mapa del panel, de día. */
type Ink = Record<'land' | 'border' | 'road' | 'edge' | 'water' | 'text' | 'halo' | 'arc', string>;
const INK: Ink = { land: '#D6E0F4', border: '#0D5B83', road: '#FFFFFF', edge: '#A9B9DB', water: '#B9C9E9', text: '#34495E', halo: '#EDF1FA', arc: '#17729E' };
/** Y los de noche: si el panel abre oscuro, el acercamiento va llegando a ellos. */
const DARK: Ink = { ...INK, land: '#15263F', border: '#8C9DBA', road: '#8197B8', edge: '#0C192C', water: '#1C4A70' };
/** Lo que rodea al país. */
const PAGE = '#E3E9F6', NIGHT = '#0F1C30';
/** Cada capa, una sola vez y en el plano de la pieza; después se agranda para la pantalla. */
const layers = (() => {
  if (typeof Path2D === 'undefined') return null;
  const path = (lines: P[][], close = false) => { const p = new Path2D(); for (const l of lines) { l.forEach((q, i) => { if (i) p.lineTo(q.x, q.y); else p.moveTo(q.x, q.y); }); if (close) p.closePath(); } return p; };
  const read = (all: number[][]) => all.map((l) => { let lon = 0, lat = 0; const out: P[] = []; for (let i = 0; i < l.length; i += 2) { lon += l[i]!; lat += l[i + 1]!; out.push(flat(lon / DETAIL_SCALE, lat / DETAIL_SCALE)); } return out; });
  return { face: path([outline], true), main: path(read(DETAIL.main)), second: path(read(DETAIL.second)), states: path(read(DETAIL.states)), rivers: path(read(DETAIL.rivers)), water: path(read(DETAIL.water), true) };
})();
const around = outline.reduce((n, p, i) => n + (i ? Math.hypot(p.x - outline[i - 1]!.x, p.y - outline[i - 1]!.y) : 0), 0);
/** `k`: hasta dónde llegó el punto; la línea lo sigue al ir y se recoge al volver. */
interface Arc { to: P; k: number; spot: number; hit: number }
type Curve = readonly [P, P, P, P];
const on = ([a, b, c, d]: Curve, t: number): P => { const u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t; return { x: a.x * p + b.x * q + c.x * r + d.x * s, y: a.y * p + b.y * q + c.y * r + d.y * s }; };

export interface Scene { /** Mientras se comprueba el ingreso, las señales van más rápido. */ hurry: (on: boolean) => void; /** Se acerca a ALAS y deja el velo puesto. `dark`: el mapa que sigue es el nocturno. */ dive: () => void; /** Dibuja de antemano el acercamiento, para que después solo haya que moverlo. */ ready: (dark: boolean) => Promise<void>; /** Sin mapa después: solo se va. */ leave: () => void; stop: () => void }
/** Cuánto se acerca, cuánto tarda y en cuántos dibujos: cada uno cubre un tramo del zoom. */
const DEPTH = 3.4, DIVE_MS = 1_150, SHEETS = 6;
const reach = (d: number) => Math.exp(d * DEPTH);
/** `opened`: cuando el país terminó de dibujarse; las señales salen después. `place`: dónde queda el centro y qué tamaño tiene. */
export function startParaguay(canvas: HTMLCanvasElement, place: (w: number, h: number) => { cx: number; cy: number; size: number }, opened: () => Promise<void> = () => Promise.resolve()): Scene {
  const ctx = canvas.getContext('2d');
  if (!ctx || !layers) return { hurry: () => {}, ready: () => Promise.resolve(), dive: () => {}, leave: () => {}, stop: () => {} };
  const still = reduced(), art = layers; let pin: HTMLCanvasElement | null = null;
  const arcs: Arc[] = ends.map((to) => ({ to, k: still ? 1 : 0, spot: still ? 1 : 0, hit: 0 }));
  const s = still ? { line: 1, fill: 1, roads: 1, pin: 1, zoom: 1, out: 1, beat: 0 } : { line: 0, fill: 0, roads: 0, pin: 0, zoom: 1, out: 1, beat: 0 };
  // El mapa se dibuja aparte y se vuelve a usar mientras no cambie: quieto casi no cuesta.
  const sheet = document.createElement('canvas'), sc = sheet.getContext('2d')!;
  let W = 0, H = 0, dpr = 1, box = { cx: 0, cy: 0, size: 1 }, drawn = '';
  const pinWidth = () => Math.max(30, Math.min(42, 0.056 * box.size));
  const at = (p: P): P => ({ x: box.cx + (p.x - middle.x) * box.size, y: box.cy + (p.y - middle.y) * box.size });

  /** El país en `c`. `zoom`: cuántas veces más grande que en el ingreso, con ALAS en `h`. */
  function paint(c: CanvasRenderingContext2D, ratio: number, h: P, zoom: number, show: { line: number; fill: number; roads: number; names: boolean }, ink: Ink) {
    const k = box.size * zoom, m = new DOMMatrix([k, 0, 0, k, h.x - hub.x * k, h.y - hub.y * k]), small = W < 768;
    const put = (p: Path2D) => { const out = new Path2D(); out.addPath(p, m); return out; }, face = put(art.face);
    const line = (p: Path2D, color: string, width: number, alpha: number) => { c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width; c.stroke(p); };
    c.setTransform(ratio, 0, 0, ratio, 0, 0); c.clearRect(0, 0, W, H); c.lineJoin = c.lineCap = 'round'; c.setLineDash([]);
    if (ink === INK) line(face, '#fff', small ? 5 : 8, show.fill * 0.4);
    c.globalAlpha = show.fill; c.fillStyle = ink.land; c.fill(face);
    c.save(); c.clip(face);
    // De cerca las rutas y los ríos toman cuerpo, como en el mapa que sigue.
    const near = zoom ** 0.36;
    c.globalAlpha = show.fill; c.fillStyle = ink.water; c.fill(put(art.water)); line(put(art.rivers), ink.water, (small ? 0.8 : 1.2) * near, show.fill); line(put(art.states), ink.border, 0.8, show.fill * 0.17);
    // Las rutas se abren desde Luque.
    if (show.roads > 0) {
      if (show.roads < 1) { c.beginPath(); c.arc(h.x, h.y, show.roads * k * 0.95, 0, FULL); c.clip(); }
      const main = put(art.main), second = put(art.second), w = (small ? 0.65 : 1) * near;
      line(second, ink.edge, 1.7 * w, 0.55); line(second, ink.road, 0.9 * w, 0.9); line(main, ink.edge, 3.2 * w, 1); line(main, ink.road, 1.9 * w, 1);
    }
    c.restore();
    if (show.line < 1) c.setLineDash([around * k * show.line, around * k]); if (show.line > 0) line(face, ink.border, small ? 1 : 1.3, 0.6); c.setLineDash([]);
    if (!show.names || show.roads <= 0) return;
    c.font = `600 ${small ? 9.5 : 11.5}px "Inter Variable", system-ui, sans-serif`; c.textBaseline = 'middle';
    for (const t of towns) {
      if (small && !t.phone) continue;
      const q = at(t.at), r = small ? 1.9 : 2.6, gap = r + (small ? 4 : 6), up = t.side === 'up' ? -gap - 4 : t.side === 'down' ? gap + 5 : 0, x = q.x + (t.side === 'left' ? -gap : t.side === 'right' ? gap : 0);
      c.globalAlpha = show.roads; c.beginPath(); c.arc(q.x, q.y, r, 0, FULL); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = ink.text; c.lineWidth = small ? 1 : 1.3; c.stroke();
      c.textAlign = t.side === 'left' ? 'right' : t.side === 'right' ? 'left' : 'center'; c.strokeStyle = ink.halo; c.lineWidth = 3; c.strokeText(t.name, x, q.y + up); c.fillStyle = ink.text; c.fillText(t.name, x, q.y + up);
    }
  }
  function map() {
    const key = [s.line, s.fill, s.roads].map((n) => n.toFixed(3)).join();
    if (key === drawn) return;
    drawn = key; paint(sc, dpr, at(hub), 1, { ...s, names: true }, INK);
  }

  function draw() {
    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    if (s.out <= 0 || !W) return;
    map();
    const home = at(hub), z = s.zoom, px = 0.6 + (box.size / 700) * 0.4, alpha = (a: number) => { c.globalAlpha = Math.max(0, Math.min(1, a)) * s.out; };
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * home.x * (1 - z), dpr * home.y * (1 - z)); alpha(1); c.drawImage(sheet, 0, 0, W, H);
    c.lineCap = 'round'; c.lineJoin = 'round';
    const trace = (curve: Curve, from: number, to: number) => { c.beginPath(); for (let n = 0; n <= 36; n++) { const q = on(curve, from + ((to - from) * n) / 36); if (n) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y); } c.stroke(); };

    for (const a of arcs) {
      if (a.k <= 0) continue;
      const bend = a.to.x < hub.x ? 0.2 : -0.2, end = at(a.to), dx = end.x - home.x, dy = end.y - home.y, nx = -dy * bend, ny = dx * bend;
      const curve: Curve = [home, { x: home.x + dx * 0.33 + nx, y: home.y + dy * 0.33 + ny }, { x: home.x + dx * 0.67 + nx, y: home.y + dy * 0.67 + ny }, end];
      c.strokeStyle = INK.arc; alpha(0.7); c.lineWidth = 1.3; trace(curve, 0, a.k);
      const q = on(curve, a.k), r = (2.6 + a.spot * 1.6) * px;
      if (a.hit > 0) { c.fillStyle = INK.arc; alpha(a.hit * 0.28); c.beginPath(); c.arc(end.x, end.y, (4 + (1 - a.hit) * 12) * px, 0, FULL); c.fill(); }
      alpha(1); c.fillStyle = '#fff'; c.beginPath(); c.arc(q.x, q.y, r + 0.8 * px, 0, FULL); c.fill(); c.fillStyle = '#0B4A6B'; c.beginPath(); c.arc(q.x, q.y, (2.6 + a.spot * 0.5) * px, 0, FULL); c.fill();
    }

    // ALAS: el mismo marcador que en el mapa, con la punta en Luque.
    if (s.pin > 0.01 && pin) {
      const w = pinWidth() * (0.6 + 0.4 * s.pin), h = (w * PIN.height) / PIN.width;
      if (s.beat > 0) { alpha(s.beat * 0.55); c.strokeStyle = INK.arc; c.lineWidth = 1.4; c.beginPath(); c.ellipse(home.x, home.y, w * (0.14 + (1 - s.beat) * 0.55), w * (0.07 + (1 - s.beat) * 0.28), 0, 0, FULL); c.stroke(); }
      alpha(s.pin); c.imageSmoothingQuality = 'high'; c.drawImage(pin, home.x - w / 2, home.y - (h * PIN.tip) / PIN.height - (1 - s.pin) * 14, w, h);
    }
  }

  // El acercamiento: el país dibujado a distintos tamaños. Después solo se mueven y se funden, y eso lo hace la placa de video sola,
  // sin esperar a la página: mientras se arma el panel sigue parejo.
  const sheets: HTMLCanvasElement[] = []; let handed = false, night = false;
  const path = (d: number): P => { const h = at(hub), m = 1 - (1 - d) ** 3; return { x: h.x + (W / 2 - h.x) * m, y: h.y + (H / 2 - h.y) * m }; };
  const step = (i: number) => i / (SHEETS - 0.6);
  /** Con el procesador (`willReadFrequently`): en la placa el dibujo quedaba para la primera vez que se muestra, en pleno zoom. */
  const sheetFor = () => {
    const i = sheets.length, el = document.createElement('canvas'), c = el.getContext('2d', { willReadFrequently: true }), ratio = Math.min(dpr, 1.5), dark = night && i >= 2;
    el.width = Math.round(W * ratio); el.height = Math.round(H * ratio); sheets.push(el);
    if (c) paint(c, ratio, path(step(i)), reach(step(i)), { line: 1, fill: 1, roads: 1, names: false }, dark ? DARK : INK);
  };
  const resize = () => {
    if (handed) return;
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = sheet.width = Math.round(W * dpr); canvas.height = sheet.height = Math.round(H * dpr); drawn = ''; box = place(W, H); sheets.length = 0; draw();
  };
  const watch = new ResizeObserver(resize); watch.observe(canvas);
  let gone = false; const again = () => { drawn = ''; if (still && !gone) draw(); };
  drawPin(false).then((p) => { pin = p; again(); }, () => undefined);
  // Los nombres se dibujan de nuevo cuando llega la letra.
  void document.fonts?.ready.then(again);
  if (still) return { hurry: () => {}, ready: () => Promise.resolve(), dive: () => {}, leave: () => {}, stop: () => { gone = true; watch.disconnect(); } };

  gsap.ticker.add(draw);
  // Cada punto sale de ALAS, marca un lugar, vuelve y sale hacia otro.
  const trips: gsap.core.Timeline[] = [], recent: P[] = [...ends]; let pace = 1;
  const travel = (i: number, wait: number, first = false) => {
    const a = arcs[i]!;
    if (!first) { a.to = nextSpot(arcs.filter((x) => x !== a && x.k > 0).map((x) => x.to), recent); recent.push(a.to); if (recent.length > 14) recent.shift(); }
    const go = 1.3 + Math.hypot(a.to.x - hub.x, a.to.y - hub.y) * 2.2;
    trips[i] = gsap.timeline({ delay: wait, onComplete: () => { gsap.fromTo(s, { beat: 0.8 }, { beat: 0, duration: 1.2, ease: 'power2.out', overwrite: 'auto' }); travel(i, 0.25 + Math.random() * 0.9); } })
      .to(a, { k: 1, duration: go, ease: 'sine.inOut' }).to(a, { spot: 1, duration: 0.45, ease: 'back.out(2)' }, '-=0.15').fromTo(a, { hit: 1 }, { hit: 0, duration: 1.3, ease: 'power2.out', immediateRender: false }, '<')
      .to(a, { spot: 0, duration: 0.3, ease: 'power2.in' }, '+=0.5').to(a, { k: 0, duration: go * 0.85, ease: 'sine.inOut' }, '-=0.1').timeScale(pace);
  };
  const intro = gsap.timeline()
    .to(s, { line: 1, duration: 1.7, ease: 'power2.inOut' }, 0.1).to(s, { fill: 1, duration: 1.8, ease: 'power1.inOut' }, 0.6)
    .to(s, { roads: 1, duration: 1.9, ease: 'power1.inOut' }, 1.1).to(s, { pin: 1, duration: 0.7, ease: 'back.out(1.7)' }, 1);
  void intro.then(() => Promise.race([opened(), new Promise<void>((ok) => { setTimeout(ok, 6_000); })])).then(() => { if (!handed && !gone) [2, 0, 3, 1, 4].forEach((i, n) => travel(i, 0.1 + n * 0.75, true)); });
  const fill = async () => { while (!handed && !gone && W && sheets.length < SHEETS) { sheetFor(); await new Promise(requestAnimationFrame); } };
  return {
    ready: (dark) => { if (dark !== night) sheets.length = 0; night = dark; return fill(); },
    dive: () => {
      while (sheets.length < SHEETS) sheetFor();
      handed = true; watch.disconnect(); intro.kill(); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]); gsap.ticker.remove(draw);
      // Va fuera de la pantalla de ingreso: sigue vivo mientras se arma el panel.
      const top = document.createElement('div'), scene = document.createElement('div'), mark = document.createElement('div'), ring = document.createElement('i'), base = document.createElement('i'), late = document.createElement('i');
      top.className = 'velo'; top.setAttribute('aria-hidden', 'true'); base.style.background = PAGE; late.style.background = NIGHT; mark.className = 'velo-marca'; scene.append(base, late, ...sheets, mark); mark.append(ring); top.append(scene);
      if (pin) { pin.style.cssText = `width:45px;left:-22.5px;top:${(-45 * PIN.tip) / PIN.width}px;transform-origin:50% ${(100 * PIN.tip) / PIN.height}%`; mark.append(pin); }
      document.body.append(top);
      const run = (el: Element, frames: Keyframe[], more: KeyframeAnimationOptions = {}) => el.animate(frames, { duration: DIVE_MS, fill: 'both', easing: 'linear', ...more });
      const ease = gsap.parseEase('power2.inOut'), N = 72, soft = (v: number) => { const k = Math.max(0, Math.min(1, v)); return k * k * (3 - 2 * k); }, frames = Array.from({ length: N + 1 }, (_, n) => ({ t: n / N, d: ease(n / N) }));
      sheets.forEach((el, i) => {
        const own = path(step(i)), z = reach(step(i)), next = i < SHEETS - 1 ? reach(step(i + 1)) : Infinity;
        run(el, frames.map(({ t, d }) => {
          const h = path(d), r = reach(d) / z, inn = i ? soft((r - 1) / 0.22) : soft(t / 0.16);
          return { offset: t, opacity: reach(d) / next > 1.26 ? 0 : inn, transform: `translate(${h.x - own.x * r}px, ${h.y - own.y * r}px) scale(${r})` };
        }));
      });
      const small = pinWidth() / 45;
      run(mark, frames.map(({ t, d }) => { const h = path(d); return { offset: t, transform: `translate(${h.x}px, ${h.y}px)` }; }));
      if (pin) run(pin, frames.map(({ t, d }) => ({ offset: t, transform: `scale(${small + (1 - small) * d})` })));
      run(base, [{ opacity: 0 }, { opacity: 1 }], { duration: 260 }); run(late, [{ opacity: 0 }, { opacity: night ? 1 : 0 }], { delay: 260, duration: 420 });
      run(ring, [{ opacity: 0.55, transform: 'scale(.28)' }, { opacity: 0, transform: 'scale(1.4)' }], { duration: 1_400, delay: DIVE_MS - 200, iterations: Infinity, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'none' });
      // Si el mapa todavía no está, el acercamiento sigue apenas: nunca se ve detenido.
      run(scene, [{ scale: 1 }, { scale: 1.1 }], { duration: 3_600, delay: DIVE_MS * 0.8, easing: 'cubic-bezier(.3, 0, .5, 1)' });
      const lands = performance.now() + DIVE_MS;
      cover({ lands: lands - 160, drop: () => top.remove(), lift: (to) => {
        if (to) run(scene, [{ translate: '0 0' }, { translate: `${to.x - W / 2}px ${to.y - H / 2}px` }], { duration: 650, easing: 'cubic-bezier(.3, 0, .2, 1)' });
        run(top, [{ opacity: 1 }, { opacity: 0 }], { duration: 650, delay: Math.max(0, lands - 160 - performance.now()), easing: 'cubic-bezier(.4, 0, .4, 1)' }).onfinish = () => top.remove();
      } });
    },
    hurry: (go) => { pace = go ? 2.2 : 1; gsap.to(trips, { timeScale: pace, duration: 0.4 }); },
    leave: () => { intro.kill(); gsap.to(s, { zoom: 1.12, duration: 0.5, ease: 'power2.in' }); gsap.to(s, { out: 0, duration: 0.3, delay: 0.18, ease: 'power1.in' }); },
    stop: () => { if (handed) return; watch.disconnect(); gsap.ticker.remove(draw); intro.kill(); gsap.killTweensOf(trips); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]); },
  };
}
