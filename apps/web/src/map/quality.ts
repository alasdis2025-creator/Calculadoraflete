/** Un cuadro más largo que esto se nota: a 60 por segundo dura 16,7 ms. */
const SLOW_MS = 21;
/** Más que esto no es lentitud: el mapa estaba quieto o la pestaña, oculta. */
const PAUSE_MS = 600;
/** Si el procesador ya ocupó esto, bajar la nitidez no ayuda. */
const BUSY_MS = 13;
const WINDOW = 45;
/** Con uno de cada cuatro cuadros largos ya se ve trabado. */
const TOLERATED = 11;
/** Dibujar uno de cada dos se nota: recién cuando la mayoría llega tarde. */
const HOPELESS = 28;
const RETRY_MS = 30_000;
/** Si ni así alcanza, se dibuja a unos 30 por segundo durante un rato: parejo se ve mejor que a los saltos. */
const CALM_MS = 8_000;

/**
 * Mantiene el mapa fluido bajando la nitidez de a poco. En un teléfono de pantalla densa, dibujar todos los puntos
 * cuesta hasta siete veces más que en una PC y la diferencia casi no se ve.
 */
export class Quality {
  readonly #levels: number[];
  /** Cuántas veces no alcanzó cada nivel: con dos no se vuelve a probar. */
  readonly #failed: number[];
  #at = 0;
  #last = 0;
  /** Cuadros largos: por la placa de video y por el procesador. */
  #slow = 0;
  #late = 0;
  #seen = 0;
  #changed = 0;
  #calmUntil = 0;

  constructor(devicePixelRatio: number) {
    const top = Math.min(2, Math.max(1, devicePixelRatio));
    this.#levels = [top, ...[1.6, 1.3, 1].filter((r) => r < top - 0.1)];
    this.#failed = this.#levels.map(() => 0);
  }

  /** Puntos de la GPU por píxel de la página. */
  get ratio(): number { return this.#levels[this.#at]!; }
  calm(now: number): boolean { return now < this.#calmUntil; }

  /** Un cuadro dibujado y lo que ocupó el procesador. `busy`: se esperaba uno detrás de otro. Devuelve si cambió `ratio`. */
  frame(now: number, cpuMs: number, busy: boolean): boolean {
    const gap = now - this.#last;
    this.#last = now;
    if (!busy || gap > PAUSE_MS || this.calm(now)) { this.#seen = this.#slow = this.#late = 0; return false; }
    this.#seen++;
    if (gap > SLOW_MS) { if (cpuMs < BUSY_MS) this.#slow++; else this.#late++; }
    const last = this.#at === this.#levels.length - 1;
    if (this.#slow > TOLERATED && !last) return this.#down(now);
    if (this.#late + this.#slow > HOPELESS) { this.#seen = this.#slow = this.#late = 0; this.#calmUntil = now + CALM_MS; return false; }
    if (this.#seen < WINDOW) return false;
    this.#seen = this.#slow = this.#late = 0;
    // Pudo ser algo pasajero, como la carga del mapa.
    if (this.#at === 0 || now - this.#changed < RETRY_MS || this.#failed[this.#at - 1]! > 1) return false;
    return this.#go(this.#at - 1, now);
  }

  #down(now: number): boolean {
    this.#failed[this.#at]!++;
    return this.#go(this.#at + 1, now);
  }
  #go(level: number, now: number): boolean {
    this.#at = level;
    this.#seen = this.#slow = this.#late = 0;
    this.#changed = now;
    return true;
  }
}
