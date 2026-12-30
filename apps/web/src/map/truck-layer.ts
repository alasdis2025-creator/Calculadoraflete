import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { BufferGeometry, Camera, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Scene, Vector3, WebGLRenderTarget, WebGLRenderer } from 'three';
import type { ShaderMaterial } from 'three';
import { mercatorY } from './geo.ts';
import { moveBody, newBody } from './truck-body.ts';
import type { Body } from './truck-body.ts';
import { TRUCK_DIMS, TRUCK_LAMPS, beamMaterial, copyMaterial, flareMaterial, groundGeometry, groundMaterial, tailGeometry, tailMaterial, truckGeometry, truckMaterial } from './truck-model.ts';
import type { Pt } from './truck-path.ts';
import { TRUCK_SIZES, leanRad, truckScale } from './truck-scale.ts';
import type { TruckSize } from './types.ts';

export interface TruckItem {
  id: string; size: TruckSize; at: Pt; facing: number | null;
  /** Relleno y borde de la base: el color del estado. */
  fill: string; ring: string;
  /** Sin GPS o sin internet: el modelo se apaga. */
  off: boolean; selected: boolean;
  /** En viaje y con datos: lleva las luces prendidas. Detenido, con el freno pisado. */
  lit: boolean; stopped: boolean;
  /** Reproducción de un viaje: va más rápido que en la realidad, pero se mueve como un camión. */
  replay?: boolean;
  tail: Pt[]; tailColor: string; tailPx: number; /** Borde, igual al de la línea del mapa. */ tailEdge: string; tailEdgePx: number;
}
export interface TruckFrame { items: TruckItem[]; /** Hora de las posiciones: la del cuadro, la misma que usa la cámara. */ now: number; night: boolean; /** Sin animaciones: los cambios son de golpe. */ still: boolean; }

export const TRUCK_LAYER_ID = 'alas-camiones-3d';

type Attributes = Record<string, number>;
/** Malla instanciada que crece sola. Los datos se escriben en `matrix` y `data` antes de `draw(n)`. */
class Batch {
  mesh!: InstancedMesh;
  readonly #base: BufferGeometry;
  readonly #material: ShaderMaterial;
  readonly #attributes: Attributes;
  readonly #scene: Scene;
  #room = 0;
  constructor(scene: Scene, base: BufferGeometry, material: ShaderMaterial, attributes: Attributes) {
    this.#scene = scene; this.#base = base; this.#material = material; this.#attributes = attributes;
    this.reserve(16);
  }
  reserve(count: number): void {
    if (count <= this.#room) return;
    this.#room = Math.max(count, this.#room * 2);
    const order = this.mesh?.renderOrder ?? 0;
    this.#drop();
    // Mismos vértices, datos por camión propios: la geometría base se comparte entre mapas.
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(this.#base.attributes)) g.setAttribute(name, a);
    g.setIndex(this.#base.index);
    for (const [name, size] of Object.entries(this.#attributes)) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(this.#room * size), size).setUsage(DynamicDrawUsage));
    this.mesh = new InstancedMesh(g, this.#material, this.#room);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = order;
    this.#scene.add(this.mesh);
  }
  get matrix(): Float32Array { return this.mesh.instanceMatrix.array as Float32Array; }
  data(name: string): Float32Array { return this.mesh.geometry.getAttribute(name).array as Float32Array; }
  draw(count: number): void {
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const name of Object.keys(this.#attributes)) this.mesh.geometry.getAttribute(name).needsUpdate = true;
  }
  #drop(): void {
    if (!this.mesh) return;
    this.#scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
  dispose(): void { this.#drop(); }
}

const colors = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let c = colors.get(hex);
  if (!c) { const n = parseInt(hex.slice(1), 16); colors.set(hex, (c = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255])); }
  return c;
}

/** Lo que se acuerda de cada camión de un cuadro a otro. */
interface Memory { /** Giro acumulado de las ruedas. */ angle: number; at: Pt; body: Body; /** Último cuadro en que se dibujó. */ seen: number; blinkUntil: number; side: number; dust: number; brake: number; /** Píxeles andados: el polvo queda en el piso. */ run: number; /** Cuándo empieza a aparecer. */ born: number; /** Desfase de su onda. */ phase: number; }
const WARM: readonly [number, number, number] = [1, 0.9, 0.7], RED: readonly [number, number, number] = [1, 0.15, 0.1], AMBER: readonly [number, number, number] = [1, 0.62, 0.1];
const smooth = (a: number, b: number, v: number) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
/** Doblando más rápido que esto prende el guiño. */
const TURN_DEG_S = 4;
/** Frena de verdad, en m/s²: prende la luz roja. */
const BRAKING = -0.7;
const REPLAY_MS = 14;
/** Más rápido que esto (radianes por milisegundo) la rueda parece girar para atrás. */
const MAX_SPIN = 0.027;
/** Un camión que aparece, o que sale de un grupo, crece hasta su tamaño. */
const GROW_MS = 420;
/** Llega pasándose apenas y vuelve. */
const grow = (k: number) => (k >= 1 ? 1 : k <= 0 ? 0 : 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2);
const WAVE_MS = 2200;

/**
 * Camiones 3D dibujados en el mismo contexto WebGL del mapa. Todo se calcula en píxeles del zoom actual alrededor
 * del centro: así la precisión simple de la GPU alcanza a cualquier zoom. Pide la escena en cada cuadro y solo
 * pide otro mientras termina de cambiar una luz.
 */
export class TruckLayer implements CustomLayerInterface {
  readonly id = TRUCK_LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  readonly #frame: () => TruckFrame;
  readonly #onFail: (error: unknown) => void;
  readonly #scene = new Scene();
  readonly #camera = new Camera();
  readonly #p = new Matrix4();
  #map: MapLibreMap | null = null;
  #renderer: WebGLRenderer | null = null;
  /** Los camiones se dibujan aparte con bordes suaves y se copian sobre el mapa: suavizar el mapa entero traba las placas modestas. */
  #target: WebGLRenderTarget | null = null;
  readonly #copy = new Scene();
  #materials: ShaderMaterial[] = [];
  #trucks: Record<TruckSize, Batch> | null = null;
  #ground: Batch | null = null;
  #tails: Batch | null = null;
  #memory = new Map<string, Memory>();
  #beams: Batch | null = null;
  #flares: Batch | null = null;
  /** 0 de día, 1 de noche: las luces se prenden de a poco. */
  #dark: number | null = null;
  #last = 0;
  /** Camiones que aparecieron en este cuadro: entran uno detrás del otro. */
  #arrivals = 0;
  #unsettled = false;
  /** Los programas de la placa se preparan aparte: hacerlo al dibujar el primer camión frenaba el mapa. */
  #built: 'NO' | 'ESPERA' | 'LISTO' = 'NO';

  constructor(frame: () => TruckFrame, onFail: (error: unknown) => void) {
    this.#frame = frame;
    this.#onFail = onFail;
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.#map = map;
    // Al cambiar de estilo la capa se vuelve a agregar: lo que ya está en la GPU sirve.
    if (this.#renderer) return;
    try {
      const renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl });
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      this.#renderer = renderer;
      this.#target = new WebGLRenderTarget(1, 1, { samples: 4, stencilBuffer: false, resolveDepthBuffer: false });
      const quad = new Mesh(groundGeometry(), copyMaterial(this.#target.texture));
      quad.frustumCulled = false;
      this.#copy.add(quad);
      const body = truckMaterial();
      const ground = groundMaterial();
      const tail = tailMaterial();
      const beam = beamMaterial();
      const flare = flareMaterial();
      this.#materials = [body, ground, tail, beam, flare];
      // Orden de dibujo: cola del recorrido, base con sombra, haz de luz, camiones, destellos.
      this.#ground = new Batch(this.#scene, groundGeometry(), ground, { iBase: 4, iFill: 4, iRing: 3, iWave: 2 });
      this.#tails = new Batch(this.#scene, tailGeometry(), tail, { iTint: 4 });
      this.#trucks = Object.fromEntries(TRUCK_SIZES.map((s) => [s, new Batch(this.#scene, truckGeometry(s), body, { iState: 2, iPose: 4 })])) as Record<TruckSize, Batch>;
      this.#beams = new Batch(this.#scene, groundGeometry(), beam, { iBeam: 4, iRear: 4 });
      this.#flares = new Batch(this.#scene, groundGeometry(), flare, { iGlow: 4 });
      this.#tails.mesh.renderOrder = 0; this.#ground.mesh.renderOrder = 1; this.#beams.mesh.renderOrder = 1.5; this.#flares.mesh.renderOrder = 3;
      for (const s of TRUCK_SIZES) this.#trucks[s].mesh.renderOrder = 2;
    } catch (error) {
      this.#onFail(error);
    }
  }

  onRemove(): void { this.#map = null; }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    const map = this.#map;
    const renderer = this.#renderer;
    const target = this.#target;
    if (!map || !renderer || !target || !this.#trucks || !this.#ground || !this.#tails || !this.#beams || !this.#flares) return;
    try {
      if (this.#built !== 'LISTO') { if (this.#built === 'NO') this.#build(renderer, target); return; }
      const { items, night, still, now } = this.#frame();
      const dt = Math.min(100, Math.max(0, now - this.#last));
      this.#last = now;
      this.#unsettled = false;
      this.#arrivals = 0;
      const dark = (this.#dark = this.#dark === null || still ? Number(night) : this.#ease(this.#dark, Number(night), dt, 420));
      const any = this.#place(map, options.defaultProjectionData.mainMatrix as unknown as ArrayLike<number>, items, { now, dt, still, dark });
      if (this.#unsettled) map.triggerRepaint();
      if (!any) return;
      for (const m of this.#materials) m.uniforms['uP']!.value = this.#p;
      this.#materials[0]!.uniforms['uNight']!.value = dark;
      this.#materials[3]!.uniforms['uNight']!.value = dark;
      this.#materials[1]!.uniforms['uShadow']!.value = 0.34 + 0.26 * dark;
      this.#materials[1]!.uniforms['uTime']!.value = (now % WAVE_MS) / WAVE_MS;
      renderer.resetState();
      const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      if (target.width !== w || target.height !== h) target.setSize(w, h);
      // Con profundidad propia, un edificio adelante no esconde a un camión.
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(this.#scene, this.#camera);
      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, w, h);
      renderer.render(this.#copy, this.#camera);
      renderer.resetState();
    } catch (error) {
      this.#onFail(error);
    }
  }

  #build(renderer: WebGLRenderer, target: WebGLRenderTarget): void {
    this.#built = 'ESPERA';
    renderer.resetState();
    renderer.setRenderTarget(target);
    const scene = renderer.compileAsync(this.#scene, this.#camera);
    renderer.setRenderTarget(null);
    const copy = renderer.compileAsync(this.#copy, this.#camera);
    renderer.resetState();
    Promise.all([scene, copy]).then(() => { if (this.#renderer !== renderer) return; this.#built = 'LISTO'; this.#map?.triggerRepaint(); }, this.#onFail);
  }

  dispose(): void {
    this.#map = null;
    this.#built = 'NO';
    for (const b of [this.#ground, this.#tails, this.#beams, this.#flares, ...Object.values(this.#trucks ?? {})]) b?.dispose();
    for (const m of this.#materials) m.dispose();
    this.#target?.dispose();
    for (const quad of this.#copy.children as Mesh<BufferGeometry, ShaderMaterial>[]) { quad.geometry.dispose(); quad.material.dispose(); }
    this.#copy.clear();
    // No suelta el contexto: es del mapa.
    this.#renderer?.dispose();
    this.#renderer = this.#ground = this.#tails = this.#beams = this.#flares = this.#trucks = this.#target = null;
    this.#materials = [];
    this.#memory.clear();
  }

  /** Se acerca a `to` y avisa si todavía no llegó. */
  #ease(from: number, to: number, dt: number, ms: number): number {
    if (Math.abs(to - from) < 0.01) return to;
    this.#unsettled = true;
    return from + (to - from) * (1 - Math.exp(-dt / ms));
  }

  /** Devuelve si hay algo para dibujar. */
  #place(map: MapLibreMap, main: ArrayLike<number>, items: TruckItem[], time: { now: number; dt: number; still: boolean; dark: number }): boolean {
    const world = 512 * 2 ** map.getZoom();
    const center = map.getCenter();
    const cx = center.lng / 360 + 0.5;
    const cy = 0.5 - mercatorY(center.lat) / 360;
    const pxPerMeter = world / (2 * Math.PI * 6_371_008.8);
    // P = matriz del mapa × mover al centro × píxeles (y hacia el norte). En doble precisión.
    const k = 1 / world;
    const P = this.#p.elements;
    for (let r = 0; r < 4; r++) {
      const [a, b, c, d] = [main[r]!, main[r + 4]!, main[r + 8]!, main[r + 12]!];
      P[r] = a * k; P[r + 4] = -b * k; P[r + 8] = c * k; P[r + 12] = a * cx + b * cy + d;
    }
    const w0 = P[15]!;
    const px = (p: Pt): [number, number] => [(p[0] / 360 + 0.5 - cx) * world, (cy - 0.5 + mercatorY(p[1]) / 360) * world];

    const b = (map.getBearing() * Math.PI) / 180;
    const R = [Math.cos(b), -Math.sin(b)] as const;
    const U = [Math.sin(b), Math.cos(b)] as const;
    const lean = leanRad(map.getPitch());
    const [cl, sl] = [Math.cos(lean), Math.sin(lean)];
    /** Recuesta un vector alrededor del eje horizontal de la pantalla: lo alto se va hacia arriba de la vista. */
    const tilt = (x: number, y: number, z: number): [number, number, number] => {
      const r = x * R[0] + y * R[1];
      const u = x * U[0] + y * U[1];
      const u2 = u * cl + z * sl;
      return [R[0] * r + U[0] * u2, R[1] * r + U[1] * u2, z * cl - u * sl];
    };
    // Luz fija respecto de quien mira: el costado visible nunca queda a oscuras.
    const [lx, ly, lz] = [-0.42, -0.5, 0.76];
    (this.#materials[0]!.uniforms['uLight']!.value as Vector3).set(...tilt(R[0] * lx + U[0] * ly, R[1] * lx + U[1] * ly, lz));

    const visible = items.flatMap((item) => {
      const [x, y] = px(item.at);
      const w = P[3]! * x + P[7]! * y + P[15]!;
      if (w <= 0) return [];
      const X = (P[0]! * x + P[4]! * y + P[12]!) / w;
      const Y = (P[1]! * x + P[5]! * y + P[13]!) / w;
      return Math.abs(X) > 1.25 || Math.abs(Y) > 1.25 ? [] : [{ item, x, y, far: Math.min(1.8, w / w0) }];
    });

    const ground = this.#ground!;
    ground.reserve(visible.length);
    const beams = this.#beams!, flares = this.#flares!;
    beams.reserve(visible.length);
    flares.reserve(visible.length * 5);
    let glows = 0;
    const trucks = this.#trucks!;
    for (const s of TRUCK_SIZES) trucks[s].reserve(visible.length);
    const count: Record<TruckSize, number> = { CHICO: 0, GRANDE: 0, ABIERTO: 0 };
    const [gm, gb, gf, gr, gw] = [ground.matrix, ground.data('iBase'), ground.data('iFill'), ground.data('iRing'), ground.data('iWave')];

    for (const [i, { item, x, y, far }] of visible.entries()) {
      const scale = pxPerMeter / Math.cos((item.at[1] * Math.PI) / 180);
      const s = truckScale(item.size, scale / far);
      const m = this.#remember(item, scale / (s.along * far * TRUCK_DIMS[item.size].wheelR), scale, time), size = time.still ? 1 : Math.max(0.01, grow((time.now - m.born) / GROW_MS));
      if (time.now < m.born + GROW_MS) this.#unsettled = true;
      const along = s.along * far * size;
      const across = s.across * far * size;
      // Sin ningún dato de dirección se dibuja de costado.
      const h = ((m.body.heading ?? 90) * Math.PI) / 180;
      const right = tilt(Math.cos(h), -Math.sin(h), 0);
      const ahead = tilt(Math.sin(h), Math.cos(h), 0);
      const up = tilt(0, 0, 1);

      const n = count[item.size]++;
      const batch = trucks[item.size];
      column(batch.matrix, n, right, across, ahead, along, up, across, x, y);
      const state = batch.data('iState');
      state[n * 2] = m.angle;
      state[n * 2 + 1] = item.off ? 0.85 : 0;
      const { pitch, roll, heave, steer } = m.body;
      batch.data('iPose').set([pitch, roll, heave, steer], n * 4);

      column(gm, i, right, 1, ahead, 1, up, 1, x, y);
      const dims = TRUCK_DIMS[item.size];
      gb.set([(dims.width / 2) * across + 6 * far, (dims.length / 2) * along + 6 * far, item.selected ? 1 : 0, far], i * 4);
      gf.set([...rgb(item.fill), 0.42], i * 4);
      gr.set(rgb(item.ring), i * 3);
      // Late solo el que está en marcha y con datos: el elegido, más fuerte.
      gw[i * 2] = item.lit && !item.stopped && !time.still ? (item.selected ? 1 : 0.45) : 0;
      gw[i * 2 + 1] = m.phase;

      const lamps = TRUCK_LAMPS[item.size], { dark } = time, low = item.stopped ? 0.55 : 1, on = item.lit ? dark : 0;
      const halfL = (dims.length / 2) * along;
      column(beams.matrix, i, right, 1, ahead, 1, up, 1, x, y);
      beams.data('iBeam').set([(dims.width / 2) * across, halfL, halfL * (item.stopped ? 1.8 : 3), 0.95 * on * low], i * 4);
      beams.data('iRear').set([lamps.front[0] * across, on * (0.35 + 0.5 * m.brake), m.dust, m.run], i * 4);
      /** Una lámpara: se ve si mira hacia la cámara. */
      const glow = (side: number, [lx, ly, lz]: readonly [number, number, number], color: readonly [number, number, number], power: number, px: number) => {
        if (power < 0.02) return;
        const [a, b, c] = [side * lx * across, ly * along, (lz + pitch * ly - roll * side * lx + heave) * across];
        column(flares.matrix, glows, [R[0], R[1], 0], px * far, [U[0], U[1], 0], px * far, [0, 0, 1], 1, x + right[0] * a + ahead[0] * b + up[0] * c, y + right[1] * a + ahead[1] * b + up[1] * c);
        flares.matrix[glows * 16 + 14] = right[2] * a + ahead[2] * b + up[2] * c;
        flares.data('iGlow').set([...color, power], glows * 4);
        glows++;
      };
      const front = smooth(-0.12, 0.45, ahead[2]), rear = smooth(-0.12, 0.45, -ahead[2]), k = Math.min(2.2, (dims.width * across) / 16);
      for (const side of [-1, 1]) {
        glow(side, lamps.front, WARM, on * low * front, 15 * k);
        glow(side, lamps.rear, RED, item.lit ? rear * Math.max(on * 0.55, m.brake * (0.55 + 0.45 * dark)) : 0, 10 * k);
      }
      if (item.lit && m.side && time.now < m.blinkUntil && time.now % 760 < 420) glow(m.side, ahead[2] >= 0 ? lamps.front : lamps.rear, AMBER, 1, 11 * k);
    }
    ground.draw(visible.length);
    beams.draw(visible.length);
    flares.draw(glows);
    for (const s of TRUCK_SIZES) trucks[s].draw(count[s]);
    // Todas, también la de un camión que quedó fuera de cuadro: su línea puede seguir a la vista.
    const tails = this.#drawTails(items, new Map(visible.map((v) => [v.item.id, v.far])), px);

    const alive = new Set(items.map((t) => t.id));
    for (const id of this.#memory.keys()) if (!alive.has(id)) this.#memory.delete(id);
    return visible.length + tails > 0;
  }

  #drawTails(items: TruckItem[], far: ReadonlyMap<string, number>, px: (p: Pt) => [number, number]): number {
    const tails = this.#tails!;
    tails.reserve(2 * items.reduce((n, item) => n + Math.max(0, item.tail.length - 1), 0));
    const [m, tint] = [tails.matrix, tails.data('iTint')];
    let n = 0;
    // Primero todos los bordes y encima el color, como en la línea del mapa.
    for (const edge of [true, false]) for (const item of items) {
      const width = (item.tailPx + (edge ? item.tailEdgePx : 0)) * (far.get(item.id) ?? 1), color = rgb(edge ? item.tailEdge : item.tailColor);
      for (let i = 1; i < item.tail.length; i++) {
        const [x0, y0] = px(item.tail[i - 1]!);
        const [x1, y1] = px(item.tail[i]!);
        const len = Math.hypot(x1 - x0, y1 - y0);
        if (len < 0.1) continue;
        const [dx, dy] = [(x1 - x0) / len, (y1 - y0) / len];
        // Un pelo más largo, para que en las curvas no se vea la junta.
        column(m, n, [dy, -dx, 0], width, [dx, dy, 0], len + width / 3, [0, 0, 1], 1, x0, y0);
        tint.set([...color, 1], n * 4);
        n++;
      }
    }
    tails.draw(n);
    return n;
  }

  /** Las ruedas giran lo que el modelo avanzó en pantalla, y solo si avanzó. `perMeter`: radianes por metro; `px`: píxeles por metro. */
  #remember(item: TruckItem, perMeter: number, px: number, { now, dt, still }: { now: number; dt: number; still: boolean }): Memory {
    let m = this.#memory.get(item.id);
    if (!m) { this.#memory.set(item.id, (m = { angle: 0, at: item.at, body: newBody(item.facing), seen: now, blinkUntil: 0, side: 0, dust: 0, brake: Number(item.stopped), run: 0, born: now + Math.min(360, 24 * this.#arrivals++), phase: (this.#memory.size * 0.618) % 1 })); return m; }
    const moved = m.at[0] !== item.at[0] || m.at[1] !== item.at[1], gap = now - m.seen, away = gap > 400;
    let d = 0;
    m.seen = now;
    if (moved) {
      const rad = Math.PI / 180;
      d = Math.hypot((item.at[0] - m.at[0]) * Math.cos(item.at[1] * rad), item.at[1] - m.at[1]) * rad * 6_371_008.8;
      m.angle = (m.angle - Math.min(d * perMeter, MAX_SPIN * dt)) % (2 * Math.PI);
      m.at = item.at;
      // De lejos casi no avanza en pantalla: el aire pasa igual.
      m.run = (m.run + Math.max(d * px, dt * 0.018)) % 4096;
    }
    if (still) { m.dust = 0; m.brake = Number(item.stopped); m.body = newBody(item.facing); return m; }
    // Volvió a entrar en cuadro: lo que hizo mientras no se veía no lo sacude.
    if (away) m.body = newBody(item.facing);
    // En marcha los cuadros ya los pide el movimiento; quieto, falta que se acomode la suspensión.
    else if (moveBody(m.body, item.facing, item.replay ? Math.min(d, (REPLAY_MS * gap) / 1000) : d, gap) && !moved) this.#unsettled = true;
    m.dust = this.#ease(m.dust, moved && !item.stopped ? 1 : 0, dt, 500);
    m.brake = this.#ease(m.brake, Number(item.stopped || m.body.accel < BRAKING), dt, 160);
    if (moved && Math.abs(m.body.yaw) > TURN_DEG_S) { m.side = Math.sign(m.body.yaw); m.blinkUntil = now + 1300; }
    // Que el guiño no quede prendido si el mapa deja de dibujar.
    if (now < m.blinkUntil) this.#unsettled = true;
    return m;
  }
}

type V3 = readonly [number, number, number];
function column(out: Float32Array, i: number, a: V3, sa: number, b: V3, sb: number, c: V3, sc: number, x: number, y: number): void {
  const o = i * 16;
  for (let r = 0; r < 3; r++) { out[o + r] = a[r]! * sa; out[o + 4 + r] = b[r]! * sb; out[o + 8 + r] = c[r]! * sc; }
  out[o + 3] = out[o + 7] = out[o + 11] = 0;
  out[o + 12] = x; out[o + 13] = y; out[o + 14] = 0; out[o + 15] = 1;
}
