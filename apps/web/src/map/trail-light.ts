import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { mercatorY } from './geo.ts';
import { TRAIL, lineWidthAt } from './overlay.ts';
import type { Pt } from './truck-path.ts';

export const TRAIL_LIGHT_ID = 'alas-luz-recorrido';
/** La luz corre siempre los mismos píxeles, los últimos antes del camión: de cerca o de lejos se ve igual de larga e igual de rápida. */
export const FLOW_PX = 620;
/** Lo que tarda una pasada, con su pausa. */
const FLOW_MS = 3000;
const REVEAL = { delayMs: 450, ms: 1700 };
const FADE_MS = 500;

/** Cuántos números lleva cada vértice: posición (2), hacia el borde (2), lado, distancia, desfase. */
export const STRIDE = 7;
/** En una curva cerrada la punta no crece más que esto. */
const MAX_MITER = 2;

type XY = readonly [number, number];
/** Mercator de 0 a 1, como lo espera la matriz del mapa. */
const toMercator = ([lon, lat]: Pt): XY => [lon / 360 + 0.5, 0.5 - mercatorY(lat) / 360];

export interface Strip { points: readonly Pt[]; /** 0 a 1: que no brillen todas a la vez. */ phase?: number; }
export interface Ribbon { vertices: Float32Array; indices: Uint32Array; /** Largo total, en unidades de Mercator. */ length: number; }

/**
 * Cinta de dos vértices por punto alrededor de `anchor` (en Mercator): así la precisión simple de la GPU alcanza.
 * La distancia va desde el comienzo, sumando las líneas anteriores; con `fromEnd`, es lo que falta para el final de cada una.
 */
export function ribbon(strips: readonly Strip[], anchor: XY, fromEnd = false): Ribbon {
  const room = strips.reduce((n, s) => n + s.points.length, 0), vertices = new Float32Array(room * 2 * STRIDE), indices = new Uint32Array(room * 6);
  let v = 0, n = 0, length = 0;
  for (const { points, phase = 0 } of strips) {
    const xs: number[] = [], ys: number[] = [], cum: number[] = [];
    for (const point of points) {
      const [x, y] = toMercator(point), last = xs.length - 1, d = last < 0 ? 0 : Math.hypot(x - xs[last]!, y - ys[last]!);
      // Repetido: no tiene dirección.
      if (last >= 0 && d < 1e-11) continue;
      xs.push(x); ys.push(y); cum.push(last < 0 ? 0 : cum[last]! + d);
    }
    const count = xs.length;
    if (count < 2) continue;
    const total = cum[count - 1]!;
    let ax = 0, ay = 0;
    for (let i = 0; i < count; i++) {
      let [bx, by] = [ax, ay];
      if (i < count - 1) { const d = cum[i + 1]! - cum[i]!; bx = (xs[i + 1]! - xs[i]!) / d; by = (ys[i + 1]! - ys[i]!) / d; }
      if (i === 0) [ax, ay] = [bx, by];
      // La mitad del ángulo entre los dos tramos; si pega la vuelta, el costado del que llega.
      let [mx, my] = [-(ay + by), ax + bx];
      const m = Math.hypot(mx, my);
      if (m < 1e-6) [mx, my] = [-ay, ax]; else { const k = Math.min(MAX_MITER, 2 / m) / m; mx *= k; my *= k; }
      const dist = fromEnd ? total - cum[i]! : length + cum[i]!;
      if (i > 0) { indices[n++] = v - 2; indices[n++] = v - 1; indices[n++] = v; indices[n++] = v; indices[n++] = v - 1; indices[n++] = v + 1; }
      for (let side = -1; side <= 1; side += 2) {
        const o = v++ * STRIDE;
        vertices[o] = xs[i]! - anchor[0]; vertices[o + 1] = ys[i]! - anchor[1]; vertices[o + 2] = mx; vertices[o + 3] = my;
        vertices[o + 4] = side; vertices[o + 5] = dist; vertices[o + 6] = phase;
      }
      [ax, ay] = [bx, by];
    }
    length += total;
  }
  return { vertices: vertices.subarray(0, v * STRIDE), indices: indices.subarray(0, n), length };
}

const VERTEX = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uM; uniform float uHalf, uPx;
layout(location=0) in vec2 aPos; layout(location=1) in vec2 aNorm; layout(location=2) in vec3 aInfo;
out float vSide; out float vDist; flat out float vPhase;
void main() {
  vSide = aInfo.x * uHalf; vDist = aInfo.y / uPx; vPhase = aInfo.z;
  gl_Position = uM * vec4(aPos + aNorm * aInfo.x * uHalf * uPx, 0., 1.);
}`;
/** Una estela con cola larga que llega hasta el camión. */
const FLOW = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uCore, uHalf, uAlpha, uGlow, uLen;
in float vSide; in float vDist; flat in float vPhase; out vec4 color;
void main() {
  float x = 1. - vDist / uLen;
  if (x < 0.) discard;
  float k = .5 - .5 * cos(3.14159 * min(1., fract(uTime + vPhase) / .8)), c = (k * 1.44 - .02 - x) / .42;
  float a = (c > 0. ? pow(max(0., 1. - c), 1.8) : max(0., 1. + c * 21.)) * uAlpha;
  float d = abs(vSide), core = (1. - smoothstep(uCore - .7, uCore + .7, d)) * .95 * a, q = d / uHalf, halo = exp(-q * q * 4.) * (1. - q) * uGlow * a;
  color = vec4(vec3(.27, .69, .925) * halo * (1. - core) + vec3(core), core + halo * (1. - core));
}`;
/** El recorrido dibujándose desde el inicio, con la punta encendida. */
const DRAW = /* glsl */ `#version 300 es
precision highp float;
uniform float uCut, uCore, uHalf, uEdge, uGlow; uniform vec3 uColor, uEdgeColor;
in float vSide; in float vDist; flat in float vPhase; out vec4 color;
void main() {
  float d = abs(vSide), q = d / uHalf, behind = uCut - vDist;
  if (behind < 0.) discard;
  float tip = exp(-behind / 46.), on = smoothstep(0., 5., behind);
  float glow = exp(-q * q * 4.) * (1. - q) * min(1., uGlow + tip * .8), edge = 1. - smoothstep(uEdge - .7, uEdge + .7, d), core = 1. - smoothstep(uCore - .7, uCore + .7, d);
  vec4 c = vec4(uColor, 1.) * glow;
  c = mix(c, vec4(uEdgeColor, 1.), edge);
  c = mix(c, vec4(mix(uColor, vec3(1.), tip * .85), 1.), core);
  color = c * on;
}`;

interface Shape { vao: WebGLVertexArrayObject; vertices: WebGLBuffer; indices: WebGLBuffer; count: number; anchor: XY; length: number; }
const rgb = (hex: string): [number, number, number] => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

/**
 * Luces de los recorridos, dibujadas en la GPU. En cada cuadro cambia solo un número (la hora): con las líneas de
 * MapLibre había que volver a pintar un degradado por camión, y eso ocupaba el procesador entero.
 */
export class TrailLight implements CustomLayerInterface {
  readonly id = TRAIL_LIGHT_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  #map: MapLibreMap | null = null;
  #gl: WebGL2RenderingContext | null = null;
  #programs: { flow: WebGLProgram; draw: WebGLProgram } | null = null;
  readonly #uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  #flow: Shape | null = null;
  #draw: Shape | null = null;
  #flowSince = 0;
  #reveal: { from: number; done: () => void } | null = null;
  night = false;

  /** Hay algo moviéndose: hace falta otro cuadro. */
  get active(): boolean { return this.#reveal !== null || (this.#flow?.count ?? 0) > 0; }
  get revealing(): boolean { return this.#reveal !== null; }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.#map = map;
    // Al cambiar de estilo la capa se vuelve a agregar: lo que ya está en la GPU sirve.
    if (this.#gl) return;
    this.#gl = gl;
    const program = (fragment: string) => {
      const p = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Luces del recorrido: ${gl.getProgramInfoLog(p)}`);
      return p;
    };
    try { this.#programs = { flow: program(FLOW), draw: program(DRAW) }; } catch (error) { console.error('[mapa]', error); }
  }
  onRemove(): void { this.#map = null; }

  /** Las líneas por las que corre la luz; terminan en el camión. Vacío la apaga. */
  setFlow(strips: readonly Strip[]): void {
    if (strips.length && !this.#flow?.count) this.#flowSince = performance.now();
    this.#flow = this.#load(this.#flow, strips, true);
  }

  /** Dibuja el recorrido de a poco y avisa al terminar. */
  reveal(parts: readonly (readonly Pt[])[], done: () => void): void {
    this.#draw = this.#load(this.#draw, parts.map((points) => ({ points })), false);
    this.#reveal = { from: performance.now() + REVEAL.delayMs, done };
  }
  stopReveal(): void { this.#reveal = null; }

  render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    const map = this.#map, programs = this.#programs;
    if (!map || !programs || !this.active) return;
    const now = performance.now(), zoom = map.getZoom(), world = 512 * 2 ** zoom, main = options.defaultProjectionData.mainMatrix as unknown as ArrayLike<number>;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const soft = lineWidthAt(1, zoom) < 1 ? lineWidthAt(1, zoom) : 1;
    const start = (p: WebGLProgram, s: Shape, half: number) => {
      gl.useProgram(p);
      // La matriz ya corrida al ancla, en doble precisión.
      const m = new Float32Array(16), [ax, ay] = s.anchor;
      for (let i = 0; i < 12; i++) m[i] = main[i]!;
      for (let r = 0; r < 4; r++) m[12 + r] = main[r]! * ax + main[4 + r]! * ay + main[12 + r]!;
      gl.uniformMatrix4fv(this.#at(p, 'uM'), false, m);
      this.#set(p, { uPx: 1 / world, uHalf: half });
    };
    const finish = (s: Shape) => { gl.bindVertexArray(s.vao); gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_INT, 0); gl.bindVertexArray(null); };
    if (this.#flow?.count && !this.#reveal) {
      start(programs.flow, this.#flow, lineWidthAt(TRAIL.selectedWidth, zoom) / 2 + 9 * soft);
      this.#set(programs.flow, { uTime: (now % FLOW_MS) / FLOW_MS, uCore: lineWidthAt(3.8, zoom) / 2, uAlpha: Math.min(1, (now - this.#flowSince) / FADE_MS), uGlow: this.night ? 0.8 : 0.62, uLen: FLOW_PX });
      finish(this.#flow);
    }
    if (this.#reveal && this.#draw?.count) {
      const k = Math.min(1, Math.max(0, (now - this.#reveal.from) / REVEAL.ms)), eased = k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2, line = lineWidthAt(TRAIL.selectedWidth, zoom) / 2;
      start(programs.draw, this.#draw, line + 12 * soft);
      this.#set(programs.draw, { uCut: eased * (this.#draw.length * world + 6), uCore: line, uEdge: line + 1.75 * soft, uGlow: (this.night ? 0.5 : 0.28) + 0.25 * Math.sin(Math.PI * k) });
      gl.uniform3fv(this.#at(programs.draw, 'uColor'), rgb(this.night ? TRAIL.selectedNight : TRAIL.selected));
      gl.uniform3fv(this.#at(programs.draw, 'uEdgeColor'), rgb(this.night ? '#0B1830' : '#ffffff'));
      finish(this.#draw);
      // Cambia capas del mapa: nunca en medio de un cuadro.
      if (k >= 1) { const { done } = this.#reveal; queueMicrotask(done); }
    }
  }

  dispose(): void {
    const gl = this.#gl;
    for (const s of [this.#flow, this.#draw]) if (gl && s) { gl.deleteVertexArray(s.vao); gl.deleteBuffer(s.vertices); gl.deleteBuffer(s.indices); }
    for (const p of Object.values(this.#programs ?? {})) gl?.deleteProgram(p);
    this.#flow = this.#draw = this.#programs = this.#gl = this.#map = this.#reveal = null;
  }

  #load(old: Shape | null, strips: readonly Strip[], fromEnd: boolean): Shape | null {
    const gl = this.#gl;
    if (!gl || !this.#programs) return null;
    const at = strips[0]?.points.at(-1), anchor: XY = at ? toMercator(at) : [0.5, 0.5], r = ribbon(strips, anchor, fromEnd);
    if (!old && !r.indices.length) return null;
    const s = old ?? { vao: gl.createVertexArray(), vertices: gl.createBuffer(), indices: gl.createBuffer(), count: 0, anchor, length: 0 };
    gl.bindVertexArray(s.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.vertices); gl.bufferData(gl.ARRAY_BUFFER, r.vertices, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.indices); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, r.indices, gl.DYNAMIC_DRAW);
    for (const [i, size, offset] of [[0, 2, 0], [1, 2, 8], [2, 3, 16]] as const) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE * 4, offset); }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return Object.assign(s, { count: r.indices.length, anchor, length: r.length });
  }
  #at(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let all = this.#uniforms.get(p);
    if (!all) this.#uniforms.set(p, (all = new Map()));
    if (!all.has(name)) all.set(name, this.#gl!.getUniformLocation(p, name));
    return all.get(name)!;
  }
  #set(p: WebGLProgram, values: Record<string, number>): void { for (const [name, v] of Object.entries(values)) this.#gl!.uniform1f(this.#at(p, name), v); }
}
