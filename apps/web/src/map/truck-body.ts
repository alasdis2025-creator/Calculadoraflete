/** Cómo se mueve la carrocería: sale solo de lo que el camión avanzó y giró en pantalla, no agrega recorrido. */
export interface Body {
  /** Rumbo dibujado, en grados, y cuánto gira por segundo. */
  heading: number | null; yaw: number;
  /** Metros por segundo, y su cambio por segundo. */
  speed: number; accel: number;
  /** Radianes: trompa arriba, inclinado a la derecha, ruedas de adelante a la derecha. */
  pitch: number; roll: number; steer: number;
  /** Metros que sube o baja por el andar. */
  heave: number;
  pitchSpeed: number; rollSpeed: number; road: number;
}
export const newBody = (heading: number | null): Body => ({ heading, yaw: 0, speed: 0, accel: 0, pitch: 0, roll: 0, steer: 0, heave: 0, pitchSpeed: 0, rollSpeed: 0, road: 0 });

const RAD = Math.PI / 180;
/** El rumbo dibujado alcanza al real enseguida y sin pasarse: tapa los quiebres entre dos datos. */
const HEADING_PULL = 18;
/** Suspensión: una oscilación por segundo, que se apaga en dos. */
const SPRING = 7, DAMPING = 0.3;
const MAX_PITCH = 0.06, MAX_ROLL = 0.07, MAX_STEER = 0.32, WHEELBASE_M = 6;
/** Más que esto en un cuadro no es andar: es un salto a otra posición. */
export const MAX_REAL_MS = 60;
const STEP_S = 1 / 90;

const limit = (v: number, max: number) => max * Math.tanh(v / max);
const short = (deg: number) => (((deg % 360) + 540) % 360) - 180;

/** Avanza `ms`. Devuelve si todavía se está acomodando. */
export function moveBody(b: Body, facing: number | null, meters: number, ms: number): boolean {
  const s = ms / 1000;
  if (s <= 0) return b.speed > 0.05;
  const seen = meters / s, v = seen > MAX_REAL_MS ? b.speed : seen;
  const was = b.speed;
  b.speed += (v - was) * (1 - Math.exp(-s / 0.14));
  b.accel += ((b.speed - was) / s - b.accel) * (1 - Math.exp(-s / 0.12));
  if (b.heading === null) b.heading = facing;
  const lean = Math.min(1, b.speed / 8);
  let off = 0;
  for (let left = s; left > 1e-6; left -= STEP_S) {
    const h = Math.min(STEP_S, left);
    if (facing !== null) {
      off = short(facing - b.heading!);
      b.yaw += (HEADING_PULL * HEADING_PULL * off - 2 * HEADING_PULL * b.yaw) * h;
      b.heading = (b.heading! + b.yaw * h + 360) % 360;
    }
    // Acelera: levanta la trompa. Frena: la baja. Dobla: se va para afuera de la curva.
    const pitchTo = limit(b.accel * 0.014, MAX_PITCH), rollTo = -limit(b.speed * b.yaw * RAD * 0.012, MAX_ROLL);
    b.pitchSpeed += (SPRING * SPRING * (pitchTo - b.pitch) - 2 * DAMPING * SPRING * b.pitchSpeed) * h;
    b.rollSpeed += (SPRING * SPRING * (rollTo - b.roll) - 2 * DAMPING * SPRING * b.rollSpeed) * h;
    b.pitch += b.pitchSpeed * h;
    b.roll += b.rollSpeed * h;
  }
  const steerTo = b.speed > 0.4 ? limit(Math.atan((WHEELBASE_M * b.yaw * RAD) / Math.max(3, b.speed)), MAX_STEER) : b.steer;
  b.steer += (steerTo - b.steer) * (1 - Math.exp(-s / 0.12));
  // El piso nunca es liso: dos ondas que no coinciden, para que no se note el ritmo. Quieto, no hay.
  b.road = (b.road + s * (0.6 + b.speed / 18)) % 1000;
  b.heave = lean * (0.016 * Math.sin(b.road * 7.3) + 0.01 * Math.sin(b.road * 11.9 + 1));
  const quiet = b.speed < 0.05 && Math.abs(off) < 0.05 && Math.abs(b.yaw) < 0.1 && Math.abs(b.pitch) + Math.abs(b.roll) < 4e-4 && Math.abs(b.pitchSpeed) + Math.abs(b.rollSpeed) < 2e-3;
  if (quiet) Object.assign(b, { speed: 0, accel: 0, yaw: 0, pitch: 0, roll: 0, pitchSpeed: 0, rollSpeed: 0, heave: 0, heading: facing ?? b.heading });
  return !quiet;
}
