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
const INK = { land: '#D6E0F4', border: '#0D5B83', road: '#FFFFFF', edge: '#A9B9DB', water: '#B9C9E9', text: '#34495E', halo: '#EDF1FA', arc: '#17729E' };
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

export interface Scene { /** Mientras se comprueba el ingreso, las señales van más rápido. */ hurry: (on: boolean) => void; /** Se acerca a ALAS y deja el velo puesto. `dark`: el mapa que sigue es el nocturno. */ dive: (dark: boolean) => void; /** Sin mapa después: solo se va. */ leave: () => void; stop: () => void }
/** `place`: dónde queda el centro y qué tamaño tiene. */
export function startParaguay(canvas: HTMLCanvasElement, place: (w: number, h: number) => { cx: number; cy: number; size: number }): Scene {
  let ctx = canvas.getContext('2d'), page = canvas;
  if (!ctx || !layers) return { hurry: () => {}, dive: () => {}, leave: () => {}, stop: () => {} };
  const still = reduced(), art = layers; let pin: HTMLCanvasElement | null = null;
  const arcs: Arc[] = ends.map((to) => ({ to, k: still ? 1 : 0, spot: still ? 1 : 0, hit: 0 }));
  const s = still ? { line: 1, fill: 1, roads: 1, pin: 1, zoom: 1, out: 1, beat: 0, dive: 0, cover: 0, extras: 1, tone: 0 } : { line: 0, fill: 0, roads: 0, pin: 0, zoom: 1, out: 1, beat: 0, dive: 0, cover: 0, extras: 1, tone: 0 };
  // El mapa se dibuja aparte y se vuelve a usar mientras no cambie: quieto casi no cuesta.
  const sheet = document.createElement('canvas'), sc = sheet.getContext('2d')!;
  let W = 0, H = 0, dpr = 1, box = { cx: 0, cy: 0, size: 1 }, drawn = '';
  /** Ancho del marcador de ALAS: al acercarse llega al que tiene en el mapa. */
  const pinWidth = () => { const w = Math.max(30, Math.min(42, 0.056 * box.size)); return w + (45 - w) * s.dive; };
  /** A dónde va ALAS al acercarse: el centro, y después donde lo muestra el mapa real. */
  const goal = { x: 0, y: 0 };
  let after = '#DCE3F4';
  const at = (p: P): P => {
    const x = box.cx + (p.x - middle.x) * box.size, y = box.cy + (p.y - middle.y) * box.size;
    if (!s.dive) return { x, y };
    const hx = box.cx + (hub.x - middle.x) * box.size, hy = box.cy + (hub.y - middle.y) * box.size, z = Math.exp(s.dive * 3.4), m = 1 - (1 - s.dive) ** 3;
    return { x: hx + (goal.x - hx) * m + (x - hx) * z, y: hy + (goal.y - hy) * m + (y - hy) * z };
  };

  function map() {
    const key = [s.line, s.fill, s.roads, s.dive, s.dive && s.extras, goal.x, goal.y].map((n) => n.toFixed(3)).join();
    if (key === drawn) return;
    drawn = key;
    const c = sc, k = box.size * Math.exp(s.dive * 3.4), o = at({ x: 0, y: 0 }), h = at(hub), m = new DOMMatrix([k, 0, 0, k, o.x, o.y]), small = W < 768;
    const put = (p: Path2D) => { const out = new Path2D(); out.addPath(p, m); return out; }, face = put(art.face);
    const line = (p: Path2D, color: string, width: number, alpha: number) => { c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width; c.stroke(p); };
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H); c.lineJoin = c.lineCap = 'round'; c.setLineDash([]);
    line(face, '#fff', small ? 5 : 8, s.fill * 0.4);
    c.globalAlpha = s.fill; c.fillStyle = INK.land; c.fill(face);
    c.save(); c.clip(face);
    c.globalAlpha = s.fill; c.fillStyle = INK.water; c.fill(put(art.water)); line(put(art.rivers), INK.water, small ? 0.8 : 1.2, s.fill); line(put(art.states), INK.border, 0.8, s.fill * 0.17);
    // Las rutas se abren desde Luque.
    if (s.roads > 0) {
      if (s.roads < 1) { c.beginPath(); c.arc(h.x, h.y, s.roads * k * 0.95, 0, FULL); c.clip(); }
      const main = put(art.main), second = put(art.second), w = small ? 0.65 : 1;
      line(second, INK.edge, 1.7 * w, 0.55); line(second, INK.road, 0.9 * w, 0.9); line(main, INK.edge, 3.2 * w, 1); line(main, INK.road, 1.9 * w, 1);
    }
    c.restore();
    if (s.line < 1) c.setLineDash([around * k * s.line, around * k]); if (s.line > 0) line(face, INK.border, small ? 1 : 1.3, 0.6); c.setLineDash([]);
    const seen = s.roads * s.extras;
    if (seen <= 0) return;
    c.font = `600 ${small ? 9.5 : 11.5}px "Inter Variable", system-ui, sans-serif`; c.textBaseline = 'middle';
    for (const t of towns) {
      if (small && !t.phone) continue;
      const q = at(t.at), r = small ? 1.9 : 2.6, gap = r + (small ? 4 : 6), up = t.side === 'up' ? -gap - 4 : t.side === 'down' ? gap + 5 : 0, x = q.x + (t.side === 'left' ? -gap : t.side === 'right' ? gap : 0);
      c.globalAlpha = seen; c.beginPath(); c.arc(q.x, q.y, r, 0, FULL); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = INK.text; c.lineWidth = small ? 1 : 1.3; c.stroke();
      c.textAlign = t.side === 'left' ? 'right' : t.side === 'right' ? 'left' : 'center'; c.strokeStyle = INK.halo; c.lineWidth = 3; c.strokeText(t.name, x, q.y + up); c.fillStyle = INK.text; c.fillText(t.name, x, q.y + up);
    }
  }

  function draw() {
    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, page.width, page.height);
    if (s.out <= 0 || !W) return;
    if (s.cover > 0) { c.globalAlpha = s.cover; c.fillStyle = '#E3E9F6'; c.fillRect(0, 0, page.width, page.height); }
    map();
    const home = at(hub), z = s.zoom, px = 0.6 + (box.size / 700) * 0.4, alpha = (a: number) => { c.globalAlpha = Math.max(0, Math.min(1, a)) * s.out; }, faint = (a: number) => alpha(a * s.extras);
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * home.x * (1 - z), dpr * home.y * (1 - z)); alpha(1); c.drawImage(sheet, 0, 0, W, H);
    // Toma el color del mapa que viene.
    if (s.tone > 0) { alpha(s.tone); c.fillStyle = after; c.fillRect(0, 0, W, H); }
    c.lineCap = 'round'; c.lineJoin = 'round';
    const trace = (curve: Curve, from: number, to: number) => { c.beginPath(); for (let n = 0; n <= 36; n++) { const q = on(curve, from + ((to - from) * n) / 36); if (n) c.lineTo(q.x, q.y); else c.moveTo(q.x, q.y); } c.stroke(); };

    for (const a of arcs) {
      if (a.k <= 0 || s.extras <= 0) continue;
      const bend = a.to.x < hub.x ? 0.2 : -0.2, end = at(a.to), dx = end.x - home.x, dy = end.y - home.y, nx = -dy * bend, ny = dx * bend;
      const curve: Curve = [home, { x: home.x + dx * 0.33 + nx, y: home.y + dy * 0.33 + ny }, { x: home.x + dx * 0.67 + nx, y: home.y + dy * 0.67 + ny }, end];
      c.strokeStyle = INK.arc; faint(0.7); c.lineWidth = 1.3; trace(curve, 0, a.k);
      const q = on(curve, a.k), r = (2.6 + a.spot * 1.6) * px;
      if (a.hit > 0) { c.fillStyle = INK.arc; faint(a.hit * 0.28); c.beginPath(); c.arc(end.x, end.y, (4 + (1 - a.hit) * 12) * px, 0, FULL); c.fill(); }
      faint(1); c.fillStyle = '#fff'; c.beginPath(); c.arc(q.x, q.y, r + 0.8 * px, 0, FULL); c.fill(); c.fillStyle = '#0B4A6B'; c.beginPath(); c.arc(q.x, q.y, (2.6 + a.spot * 0.5) * px, 0, FULL); c.fill();
    }

    // ALAS: el mismo marcador que en el mapa, con la punta en Luque.
    if (s.pin > 0.01 && pin) {
      const w = pinWidth() * (0.6 + 0.4 * s.pin), h = (w * PIN.height) / PIN.width;
      if (s.beat > 0) { alpha(s.beat * 0.55); c.strokeStyle = INK.arc; c.lineWidth = 1.4; c.beginPath(); c.ellipse(home.x, home.y, w * (0.14 + (1 - s.beat) * 0.55), w * (0.07 + (1 - s.beat) * 0.28), 0, 0, FULL); c.stroke(); }
      alpha(s.pin); c.imageSmoothingQuality = 'high'; c.drawImage(pin, home.x - w / 2, home.y - (h * PIN.tip) / PIN.height - (1 - s.pin) * 14, w, h);
    }
  }

  const resize = () => {
    if (s.dive) return;
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = sheet.width = Math.round(W * dpr); canvas.height = sheet.height = Math.round(H * dpr); drawn = ''; box = place(W, H); draw();
  };
  const watch = new ResizeObserver(resize); watch.observe(canvas);
  let gone = false; const again = () => { drawn = ''; if (still && !gone) draw(); };
  drawPin(false).then((p) => { pin = p; again(); }, () => undefined);
  // Los nombres se dibujan de nuevo cuando llega la letra.
  void document.fonts?.ready.then(again);
  if (still) return { hurry: () => {}, dive: () => {}, leave: () => {}, stop: () => { gone = true; watch.disconnect(); } };

  gsap.ticker.add(draw);
  // Cada punto sale de ALAS, marca un lugar, vuelve y sale hacia otro.
  const trips: gsap.core.Timeline[] = [], recent: P[] = [...ends]; let pace = 1;
  const travel = (i: number, wait: number, first = false) => {
    const a = arcs[i]!;
    if (!first) { a.to = nextSpot(arcs.filter((x) => x !== a && x.k > 0).map((x) => x.to), recent); recent.push(a.to); if (recent.length > 14) recent.shift(); }
    const go = 1.3 + Math.hypot(a.to.x - hub.x, a.to.y - hub.y) * 2.2;
    trips[i] = gsap.timeline({ delay: wait, onComplete: () => { if (!s.dive) gsap.fromTo(s, { beat: 0.8 }, { beat: 0, duration: 1.2, ease: 'power2.out', overwrite: 'auto' }); travel(i, 0.25 + Math.random() * 0.9); } })
      .to(a, { k: 1, duration: go, ease: 'sine.inOut' }).to(a, { spot: 1, duration: 0.45, ease: 'back.out(2)' }, '-=0.15').fromTo(a, { hit: 1 }, { hit: 0, duration: 1.3, ease: 'power2.out', immediateRender: false }, '<')
      .to(a, { spot: 0, duration: 0.3, ease: 'power2.in' }, '+=0.5').to(a, { k: 0, duration: go * 0.85, ease: 'sine.inOut' }, '-=0.1').timeScale(pace);
  };
  [2, 0, 3, 1, 4].forEach((i, n) => travel(i, 1.9 + n * 0.75, true));
  const intro = gsap.timeline()
    .to(s, { line: 1, duration: 1.7, ease: 'power2.inOut' }, 0.1).to(s, { fill: 1, duration: 1.8, ease: 'power1.inOut' }, 0.6)
    .to(s, { roads: 1, duration: 1.9, ease: 'power1.inOut' }, 1.1).to(s, { pin: 1, duration: 0.7, ease: 'back.out(1.7)' }, 1);
  let handed = false;
  return {
    dive: (dark) => {
      // Un lienzo propio, fuera de la pantalla de ingreso: sigue vivo mientras se arma el panel.
      const top = document.createElement('canvas'), next = top.getContext('2d');
      if (!next) return;
      top.width = canvas.width; top.height = canvas.height; top.setAttribute('aria-hidden', 'true'); top.className = 'velo'; next.drawImage(canvas, 0, 0); document.body.append(top); canvas.style.visibility = 'hidden';
      handed = true; watch.disconnect(); intro.kill(); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]);
      page = top; ctx = next; Object.assign(s, { line: 1, fill: 1, roads: 1, pin: 1, beat: 0 }); goal.x = W / 2; goal.y = H / 2;
      gsap.to(s, { extras: 0, duration: 0.25 }); gsap.to(s, { cover: 1, duration: 0.45, ease: 'power1.in' });
      gsap.to(s, { dive: 1, duration: 1.05, ease: 'power2.inOut' }); after = dark ? '#0F1D32' : '#DCE3F4'; gsap.to(s, { tone: dark ? 1 : 0.85, duration: 0.6, delay: 0.45 });
      const breathe = gsap.fromTo(s, { beat: 1 }, { beat: 0, duration: 1.3, ease: 'power2.out', repeat: -1, delay: 0.95, immediateRender: false });
      const end = () => { gsap.ticker.remove(draw); breathe.kill(); gsap.killTweensOf([s, goal]); top.remove(); };
      cover({ drop: end, lift: (to) => {
        const left = 1 - s.dive;
        if (to) gsap.to(goal, { x: to.x, y: to.y, duration: 0.5, ease: 'power2.out' });
        gsap.to(top, { opacity: 0, duration: 0.75, delay: left > 0 ? left * 0.6 : 0, ease: 'power1.inOut', onComplete: end });
      } });
    },
    hurry: (go) => { pace = go ? 2.2 : 1; gsap.to(trips, { timeScale: pace, duration: 0.4 }); },
    leave: () => { intro.kill(); gsap.to(s, { zoom: 1.12, duration: 0.5, ease: 'power2.in' }); gsap.to(s, { out: 0, duration: 0.3, delay: 0.18, ease: 'power1.in' }); },
    stop: () => { if (handed) return; watch.disconnect(); gsap.ticker.remove(draw); intro.kill(); gsap.killTweensOf(trips); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]); },
  };
}
