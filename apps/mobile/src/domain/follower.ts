import { ahead, ARRIVED_M, measured, progress, strayed } from '@alas/core/guide';
import type { Route, RoutePath } from '@alas/core/guide';

/** El trayecto guardado y cuánto se anduvo: los usan la pantalla y la notificación del viaje. */
export const GUIDE_KEY = 'trayecto', GUIDE_AT = 'trayecto_m';
export const guideTarget = (tripId: string, to: { lat: number; lon: number }): string => `${tripId} ${to.lat} ${to.lon}`;
const AGAIN_MS = 15_000, RETRY_MS = 30_000, NO_WAY_MS = 5 * 60_000;
export interface GuideView { /** Cambia cuando hay que volver a dibujarlo. */ key: string; line: [number, number][]; leftM: number; leftS: number }
export interface Saved { path: RoutePath; m: number }

/** Sigue un viaje sobre su trayecto: cuánto falta y cuándo hace falta pedir otro. No sabe de red ni de pantallas. */
export class Follower {
  readonly target: string;
  private route: Route | null = null;
  private m = 0;
  private n = 0;
  private out = 0;
  private askedMs: number | null = null;
  private busy = false;
  private none = false;
  private lost = false;
  private seen: GuideView | null = null;
  /** `target` identifica viaje y destino. `saved`: el trayecto que ya se había bajado, para seguir sin señal. */
  constructor(target: string, saved: Saved | null = null) { this.target = target; if (saved) this.accept(saved.path, saved.m); }

  /** Una posición nueva. Devuelve si hay que pedir un trayecto: al salir, o tras dos posiciones seguidas fuera de la línea. */
  step(p: { lat: number; lon: number; accuracyM: number | null }, now: number): boolean {
    if (this.route) {
      const at = progress(this.route, p, this.m);
      if (!strayed(at.off, p.accuracyM)) { this.out = 0; if (at.m !== this.m) { this.m = at.m; this.seen = null; } return false; }
      this.out++;
    }
    return this.wants(now);
  }
  /** Sin respuesta se vuelve a pedir, pero no a cada rato. Un reloj que se atrasó no frena el pedido. */
  wants(now: number): boolean {
    if (this.busy || this.none || (this.route && this.out < 2)) return false;
    return this.askedMs === null || Math.abs(now - this.askedMs) >= (this.lost ? NO_WAY_MS : this.route ? AGAIN_MS : RETRY_MS);
  }
  asking(now: number): void { this.busy = true; this.askedMs = now; }
  failed(): void { this.busy = false; }
  /** `ready: false` = el servidor no tiene las calles: no se insiste. Sin camino no se dibuja nada, nunca una recta. */
  answered(r: { ready: boolean; path: RoutePath | null }): boolean {
    this.busy = false; this.none = !r.ready; this.lost = r.ready && !r.path;
    if (!r.path || r.path.line.length < 2) return false;
    this.accept(r.path, 0); return true;
  }
  private accept(path: RoutePath, m: number): void { this.route = measured(path); this.m = m; this.out = 0; this.n++; this.seen = null; }

  get metres(): number { return this.m; }
  view(): GuideView | null {
    if (!this.route) return null;
    const total = this.route.cum.at(-1)!, left = Math.max(0, total - this.m), share = total ? left / total : 0;
    if (left < ARRIVED_M) return null;
    // El mismo objeto mientras nada cambie: el mapa no vuelve a recibir la línea.
    return this.seen ??= { key: `${this.target} ${this.n}`, line: ahead(this.route, this.m), leftM: this.route.distanceM * share, leftS: this.route.durationS * share };
  }
}
