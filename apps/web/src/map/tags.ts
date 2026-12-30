import gsap from 'gsap';
import { STEM_PX } from './tag-layout.ts';
import type { TagPlacement } from './tag-layout.ts';
import { truckChips } from './truck-status.ts';
import type { LiveTruck } from './types.ts';
import { fullName, plateOf, sizeOf } from '../lib/fleet.ts';
import { time } from '../lib/format.ts';
import type { TruckSize } from '../lib/types.ts';
import { truckGlyph } from '../ui/truck-glyph-paths.ts';

const KM = new Intl.NumberFormat('es-PY', { maximumFractionDigits: 0 });
const KM_SHORT = new Intl.NumberFormat('es-PY', { maximumFractionDigits: 1 });

export function formatKm(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  return meters < 10_000 ? KM_SHORT.format(meters / 1000) : KM.format(meters / 1000);
}

export function destinationText(t: Pick<LiveTruck, 'tripId' | 'destinationName'>): string {
  if (t.tripId === null) return 'Sin viaje';
  return t.destinationName ? `A ${t.destinationName}` : 'Sin destino';
}

/** Lo que anuncia un lector de pantalla: la ficha entera en una frase. */
export function tagLabel(t: LiveTruck): string {
  const km = t.tripId === null ? '' : `, ${formatKm(t.distanceM)} km recorridos`;
  return `Camión ${fullName(t)}, ${truckChips(t).map((c) => c.label.toLowerCase()).join(' y ')}${km}. ${t.city ? `${t.city}. ` : ''}${destinationText(t)}.`;
}

interface Tag { root: HTMLElement; button: HTMLButtonElement; icon: HTMLElement; city: HTMLElement; name: HTMLElement; plate: HTMLElement; provider: HTMLElement; chips: HTMLElement; km: HTMLElement; since: HTMLElement; signature: string; }

function el(tag: string, className: string, ...children: Node[]): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';
function glyph(size: TruckSize): SVGElement {
  const svg = document.createElementNS(SVG, 'svg'), { width, paths } = truckGlyph(size);
  svg.setAttribute('viewBox', `0 0 ${width} 17`);
  for (const p of paths) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', p.d);
    if (p.opacity) path.setAttribute('opacity', String(p.opacity));
    svg.append(path);
  }
  return svg;
}

/** Tres puntitos que laten mientras el camión está andando. */
export function dots(): HTMLElement {
  const node = el('span', 'alas-dots', el('i', ''), el('i', ''), el('i', ''));
  node.setAttribute('aria-hidden', 'true');
  return node;
}

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface TagCallbacks {
  onSelect: (id: string) => void;
  /** El puntero o el foco entró (id) o salió (null) de una ficha. */
  onPoint: (id: string | null) => void;
}

/** Fichas en DOM, sin React: cada cuadro cambia solo su `transform`. Los datos entran siempre como texto. */
export class TruckTags {
  readonly #layer = el('div', 'alas-tags');
  readonly #tags = new Map<string, Tag>();
  readonly #callbacks: TagCallbacks;

  constructor(parent: HTMLElement, callbacks: TagCallbacks) {
    this.#callbacks = callbacks;
    parent.append(this.#layer);
  }

  /** Con modelo 3D la ficha no dibuja su punto y deja lugar para el camión. null = con punto. */
  setStem(px: number | null): void {
    this.#layer.classList.toggle('alas-tags-3d', px !== null);
    this.#layer.style.setProperty('--stem', `${px ?? STEM_PX}px`);
  }

  /** Ficha con el foco del teclado: no se puede quitar de abajo de quien la está usando. */
  get focusedId(): string | null {
    const active = document.activeElement;
    for (const [id, t] of this.#tags) if (t.button === active) return id;
    return null;
  }

  render(placements: readonly TagPlacement[], trucks: ReadonlyMap<string, LiveTruck>, selectedId: string | null): void {
    const keep = new Set(placements.map((p) => p.id));
    for (const [id, tag] of this.#tags) {
      if (keep.has(id)) continue;
      this.#leave(tag);
      this.#tags.delete(id);
    }
    for (const p of placements) {
      const truck = trucks.get(p.id);
      if (!truck) continue;
      const tag = this.#tags.get(p.id) ?? this.#create(p.id);
      const chips = truck.tripId === null ? [{ status: 'SIN_CONEXION' as const, label: 'Sin viaje' }] : truckChips(truck);
      const signature = JSON.stringify([p, truck.plate, truck.truckName, truck.city, truck.distanceM, truck.tripId, truck.destinationName, truck.providerName, truck.startedAt, sizeOf(truck), chips, p.id === selectedId]);
      if (tag.signature === signature) continue;
      tag.signature = signature;
      tag.root.className = `alas-tag${p.below ? ' alas-tag-below' : ''}${p.id === selectedId ? ' alas-tag-selected' : ''}`;
      tag.root.style.setProperty('--dx', `${p.dx}px`);
      tag.root.dataset['status'] = chips[0]!.status;
      tag.button.setAttribute('aria-label', tagLabel(truck));
      tag.button.setAttribute('aria-pressed', String(p.id === selectedId));
      tag.plate.textContent = truck.plate;
      tag.city.textContent = truck.city ?? '';
      tag.name.textContent = plateOf(truck) && truck.truckName !== truck.providerName ? truck.truckName! : '';
      tag.provider.textContent = truck.providerName;
      tag.km.textContent = truck.tripId === null ? '' : `${formatKm(truck.distanceM)} km`;
      tag.since.textContent = truck.tripId === null ? '' : `Salió ${time(truck.startedAt)}`;
      tag.icon.replaceChildren(glyph(sizeOf(truck)));
      tag.chips.replaceChildren(...chips.map((c) => {
        const chip = el('span', 'alas-chip', el('i', ''), document.createTextNode(c.label), ...(c.status === 'EN_MOVIMIENTO' ? [dots()] : []));
        chip.dataset['status'] = c.status;
        return chip;
      }));
    }
  }

  /** `round`: en reposo va a píxel entero para que el texto quede nítido; en movimiento no, para que no vibre. */
  place(positionOf: (id: string) => { x: number; y: number } | null, round: boolean): void {
    for (const [id, { root }] of this.#tags) {
      const p = positionOf(id);
      if (!p) continue;
      const transform = `translate(${round ? Math.round(p.x) : p.x.toFixed(2)}px, ${round ? Math.round(p.y) : p.y.toFixed(2)}px)`;
      if (root.style.transform !== transform) root.style.transform = transform;
    }
  }

  /** Sale hacia donde nació. Ya no cuenta como ficha: no recibe el puntero. */
  #leave({ root, button }: Tag): void {
    gsap.killTweensOf(button);
    if (still()) { root.remove(); return; }
    root.style.pointerEvents = 'none';
    root.setAttribute('aria-hidden', 'true');
    button.tabIndex = -1;
    gsap.to(button, { opacity: 0, scale: 0.94, y: 6, duration: 0.16, ease: 'power2.in', onComplete: () => root.remove() });
  }

  destroy(): void {
    for (const { button } of this.#tags.values()) gsap.killTweensOf(button);
    this.#tags.clear();
    this.#layer.remove();
  }

  #create(id: string): Tag {
    const city = el('span', 'alas-tag-city');
    const name = el('span', 'alas-tag-name');
    const plate = el('span', 'alas-tag-plate');
    const chips = el('span', 'alas-tag-chips');
    const provider = el('span', 'alas-tag-provider');
    const icon = el('span', 'alas-tag-icon');
    const km = el('span', 'alas-tag-km');
    const since = el('span', 'alas-tag-since');
    const button = el('button', 'alas-tag-card',
      el('span', 'alas-tag-head', icon, el('span', 'alas-tag-who', provider, name, el('span', 'alas-tag-row', plate, km))), city, el('span', 'alas-tag-foot', chips, since),
    ) as HTMLButtonElement;
    button.type = 'button';
    const root = el('div', 'alas-tag', el('span', 'alas-tag-stem'), el('span', 'alas-tag-dot'), button);

    // Arrastrar el mapa agarrándolo de una ficha no la elige.
    let from: { x: number; y: number } | null = null;
    root.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY }; });
    root.addEventListener('click', (e) => {
      const dragged = e.detail > 0 && from !== null && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4;
      if (!dragged) this.#callbacks.onSelect(id);
    });
    root.addEventListener('pointerenter', () => this.#callbacks.onPoint(id));
    root.addEventListener('pointerleave', () => this.#callbacks.onPoint(null));
    button.addEventListener('focus', () => this.#callbacks.onPoint(id));
    button.addEventListener('blur', () => this.#callbacks.onPoint(null));

    this.#layer.append(root);
    if (!still()) gsap.from(button, { opacity: 0, scale: 0.86, y: 14, transformOrigin: '50% 100%', duration: 0.42, ease: 'back.out(1.6)', clearProps: 'opacity,transform' });
    const tag: Tag = { root, button, icon, city, name, plate, provider, chips, km, since, signature: '' };
    this.#tags.set(id, tag);
    return tag;
  }
}

/** ¿Es parte de una ficha? Las fichas viven dentro del contenedor del mapa para no cortar la rueda ni el arrastre. */
export function isOnTag(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest('.alas-tag') !== null;
}
