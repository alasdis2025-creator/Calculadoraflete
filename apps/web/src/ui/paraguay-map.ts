import { PARAGUAY_RING } from '../map/paraguay.ts';
import { cover } from './entry.ts';
import { gsap, reduced } from './motion.tsx';

/**
 * Fondo del ingreso: Paraguay plano, ALAS en su lugar y unos arcos que salen de ahí.
 * Es un adorno: los arcos no son viajes.
 */
export interface P { x: number; y: number }
const FULL = Math.PI * 2;
const COS = Math.cos((23.45 * Math.PI) / 180);
const frame = (() => {
  const xs = PARAGUAY_RING.map((p) => p[0] * COS), ys = PARAGUAY_RING.map((p) => -p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  return { x: x0 + w / 2, y: y0 + h / 2, k: 1 / Math.max(w, h) };
})();
/** Al plano de la pieza: el país entra en un cuadrado de lado 1 con el centro en 0. */
const flat = (lon: number, lat: number): P => ({ x: (lon * COS - frame.x) * frame.k, y: (-lat - frame.y) * frame.k });
/** Saca los quiebres más chicos que `gap` (Douglas-Peucker). */
function simple(line: P[], gap: number): P[] {
  const a = line[0]!, b = line.at(-1)!, l = Math.hypot(b.x - a.x, b.y - a.y); let far = 0, pick = 0;
  line.forEach((p, i) => { const d = l ? Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / l : Math.hypot(p.x - a.x, p.y - a.y); if (d > far) { far = d; pick = i; } });
  return far > gap ? [...simple(line.slice(0, pick + 1), gap).slice(0, -1), ...simple(line.slice(pick), gap)] : [a, b];
}
/** Redondea las esquinas (Chaikin). */
const round = (ring: P[]): P[] => ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length]!; return [{ x: a.x * 0.8 + b.x * 0.2, y: a.y * 0.8 + b.y * 0.2 }, { x: a.x * 0.2 + b.x * 0.8, y: a.y * 0.2 + b.y * 0.8 }]; });
/** La silueta, limpia: sin el detalle de los ríos. Es un dibujo; el límite exacto está en el mapa del panel. */
export const outline: P[] = (() => {
  const ring = PARAGUAY_RING.map(([lon, lat]) => flat(lon, lat)), [a, b] = [ring[0]!, ring.at(-1)!];
  return round(round(round(simple(Math.hypot(a.x - b.x, a.y - b.y) > 1e-9 ? [...ring, a] : ring, 0.0085).slice(0, -1))));
})();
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
/** Con los que abre: pocos y repartidos por el país. */
export const ends: P[] = ([[-60.7, -21.4], [-56.3, -22.9], [-54.8, -24.9], [-55.9, -26.9], [-59.7, -23.3]] as const).map(([a, b]) => flat(a, b));
/** Lugares del dibujo a los que puede ir un punto: adentro, lejos del borde y de ALAS. No son destinos reales. */
export const spots: P[] = (() => {
  const out: P[] = [], step = 0.075, edge = 0.038;
  for (let row = 0, y = -0.46; y < 0.5; y += step * 0.87, row++) for (let x = -0.48 + (row % 2) * (step / 2); x < 0.5; x += step)
    if (Math.hypot(x - hub.x, y - hub.y) > 0.19 && Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).every((a) => inside({ x: x + Math.cos(a) * edge, y: y + Math.sin(a) * edge }))) out.push({ x, y });
  return out;
})();
/** El próximo lugar: ninguno de los últimos, y separado de los que están a la vista. */
export function nextSpot(busy: P[], recent: P[], random = Math.random): P {
  const angle = (p: P) => Math.atan2(p.y - hub.y, p.x - hub.x), apart = (a: P, b: P) => { const d = Math.abs(angle(a) - angle(b)); return Math.min(d, FULL - d); };
  const free = spots.filter((p) => !recent.includes(p)), clear = free.filter((p) => busy.every((b) => Math.hypot(p.x - b.x, p.y - b.y) > 0.17 && apart(p, b) > 0.3));
  const from = clear.length ? clear : free;
  return from[Math.floor(random() * from.length)]!;
}

/** El isotipo dentro de logo-alas.png. */
const MARK = { x: 0, y: 6, w: 97, h: 78 };
/** Franjas de color alrededor de ALAS, de afuera hacia adentro: cada una suma un poco de azul. */
const BANDS = [0.74, 0.56, 0.4, 0.26, 0.14];
/** `k`: hasta dónde llegó el punto; la línea lo sigue al ir y se recoge al volver. */
interface Arc { to: P; k: number; spot: number; hit: number }
type Curve = readonly [P, P, P, P];
const on = ([a, b, c, d]: Curve, t: number): P => { const u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t; return { x: a.x * p + b.x * q + c.x * r + d.x * s, y: a.y * p + b.y * q + c.y * r + d.y * s }; };

export interface Scene { /** Mientras se comprueba el ingreso, las señales van más rápido. */ hurry: (on: boolean) => void; /** Se acerca a ALAS y deja el velo puesto. `dark`: el mapa que sigue es el nocturno. */ dive: (dark: boolean) => void; /** Sin mapa después: solo se va. */ leave: () => void; stop: () => void }
/** `place`: dónde queda el centro y qué tamaño tiene. */
export function startParaguay(canvas: HTMLCanvasElement, place: (w: number, h: number) => { cx: number; cy: number; size: number }): Scene {
  let ctx = canvas.getContext('2d'), page = canvas;
  if (!ctx) return { hurry: () => {}, dive: () => {}, leave: () => {}, stop: () => {} };
  const still = reduced(), mark = new Image();
  const arcs: Arc[] = ends.map((to) => ({ to, k: still ? 1 : 0, spot: still ? 1 : 0, hit: 0 }));
  const s = still ? { line: 1, fill: 1, pin: 1, zoom: 1, out: 1, beat: 0, dive: 0, cover: 0, extras: 1, tone: 0 } : { line: 0, fill: 0, pin: 0, zoom: 1, out: 1, beat: 0, dive: 0, cover: 0, extras: 1, tone: 0 };
  // El mapa se dibuja aparte y se vuelve a usar mientras no cambie: quieto casi no cuesta.
  const sheet = document.createElement('canvas'), sc = sheet.getContext('2d')!;
  let W = 0, H = 0, dpr = 1, box = { cx: 0, cy: 0, size: 1 }, drawn = '';
  /** Radio de la ficha de ALAS. */
  const chip = () => Math.max(15, 0.03 * box.size);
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
    const key = [s.line, s.fill, s.dive, goal.x, goal.y].map((n) => n.toFixed(3)).join();
    if (key === drawn) return;
    drawn = key;
    const c = sc, face = new Path2D(); let length = 0;
    outline.map(at).forEach((q, i, all) => { if (i) { face.lineTo(q.x, q.y); length += Math.hypot(q.x - all[i - 1]!.x, q.y - all[i - 1]!.y); } else face.moveTo(q.x, q.y); }); face.closePath();
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H); c.lineJoin = 'round'; c.setLineDash([]);
    const a = at({ x: -0.4, y: -0.5 }), b = at({ x: 0.4, y: 0.5 }), h = at(hub), size = b.y - a.y;
    // Un borde ancho y muy suave lo despega del fondo.
    c.globalAlpha = s.fill * 0.35; c.strokeStyle = '#fff'; c.lineWidth = Math.min(14, size * 0.016); c.stroke(face);
    const base = c.createLinearGradient(a.x, a.y, b.x, b.y); base.addColorStop(0, '#CFDBF4'); base.addColorStop(1, '#B4C8EA');
    c.globalAlpha = s.fill; c.fillStyle = base; c.fill(face);
    // Las franjas se abren desde Luque.
    c.save(); c.clip(face); c.fillStyle = '#17729E';
    BANDS.forEach((r, i) => { c.globalAlpha = s.fill * (0.065 + i * 0.02); c.beginPath(); c.arc(h.x, h.y, r * size * (0.55 + 0.45 * s.fill), 0, FULL); c.fill(); });
    c.restore();
    c.globalAlpha = 1; c.strokeStyle = '#fff'; c.lineWidth = 1.5; if (s.line < 1) c.setLineDash([length * s.line, length]); if (s.line > 0) c.stroke(face);
  }

  function draw() {
    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, page.width, page.height);
    if (s.out <= 0 || !W) return;
    if (s.cover > 0) { c.globalAlpha = s.cover; c.fillStyle = '#DEE5F5'; c.fillRect(0, 0, page.width, page.height); }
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
      c.strokeStyle = '#fff'; faint(0.78); c.lineWidth = 1.2; trace(curve, 0, a.k);
      const q = on(curve, a.k), r = (2.6 + a.spot * 1.6) * px;
      if (a.hit > 0) { c.fillStyle = '#fff'; faint(a.hit * 0.4); c.beginPath(); c.arc(end.x, end.y, (4 + (1 - a.hit) * 12) * px, 0, FULL); c.fill(); }
      // En camino es un punto azul; al llegar se abre en blanco y marca el lugar.
      faint(1); c.fillStyle = '#fff'; c.beginPath(); c.arc(q.x, q.y, r + 0.8 * px, 0, FULL); c.fill(); c.fillStyle = '#0B4A6B'; c.beginPath(); c.arc(q.x, q.y, (2.6 - a.spot * 0.4) * px, 0, FULL); c.fill();
    }

    // ALAS: una ficha blanca y plana, con el isotipo en sus colores. El centro marca Luque.
    if (s.pin > 0.01) {
      const r = chip() * (0.7 + 0.3 * s.pin) * (1 + s.dive * 0.2);
      c.strokeStyle = '#fff'; c.lineWidth = 1.4;
      if (s.beat > 0) { alpha(s.beat * 0.7); c.beginPath(); c.arc(home.x, home.y, r * (1 + (1 - s.beat) * 0.7), 0, FULL); c.stroke(); }
      alpha(s.pin); c.fillStyle = '#fff'; c.beginPath(); c.arc(home.x, home.y, r, 0, FULL); c.fill();
      if (mark.complete && mark.naturalWidth) { const w = r * 0.98, h = (w * MARK.h) / MARK.w; alpha(s.pin); c.imageSmoothingQuality = 'high'; c.drawImage(mark, MARK.x, MARK.y, MARK.w, MARK.h, home.x - w / 2, home.y - h * 0.56, w, h); }
    }
  }

  const resize = () => {
    if (s.dive) return;
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2); canvas.width = sheet.width = Math.round(W * dpr); canvas.height = sheet.height = Math.round(H * dpr); drawn = ''; box = place(W, H); draw();
  };
  const watch = new ResizeObserver(resize); watch.observe(canvas);
  mark.onload = () => { if (still) draw(); };
  mark.src = '/logo-alas.png';
  if (still) return { hurry: () => {}, dive: () => {}, leave: () => {}, stop: () => { watch.disconnect(); mark.onload = null; } };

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
    .to(s, { pin: 1, duration: 0.8, ease: 'power3.out' }, 1.2);
  let handed = false;
  return {
    dive: (dark) => {
      // Un lienzo propio, fuera de la pantalla de ingreso: sigue vivo mientras se arma el panel.
      const top = document.createElement('canvas'), next = top.getContext('2d');
      if (!next) return;
      top.width = canvas.width; top.height = canvas.height; top.setAttribute('aria-hidden', 'true'); top.className = 'velo'; next.drawImage(canvas, 0, 0); document.body.append(top); canvas.style.visibility = 'hidden';
      handed = true; watch.disconnect(); intro.kill(); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]);
      page = top; ctx = next; Object.assign(s, { line: 1, fill: 1, pin: 1, beat: 0 }); goal.x = W / 2; goal.y = H / 2;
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
    stop: () => { if (handed) return; watch.disconnect(); gsap.ticker.remove(draw); mark.onload = null; intro.kill(); gsap.killTweensOf(trips); trips.forEach((t) => t.kill()); gsap.killTweensOf([s, ...arcs]); },
  };
}
