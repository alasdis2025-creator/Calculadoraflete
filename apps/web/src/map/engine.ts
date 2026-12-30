import {
  GPUInitializationError, Map as MapLibreMap, Marker, Popup, addProtocol, setWorkerUrl,
} from 'maplibre-gl';
import type { GeoJSONSource, MapMouseEvent, PointLike, StyleSpecification } from 'maplibre-gl';
// MapLibre 6 busca su worker al lado del módulo; con Vite empaquetado no está ahí y hay que indicarle la dirección.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import gsap from 'gsap';
import { Protocol } from 'pmtiles';
import {
  accuracyFeature, collection, courseAt, groupFeatures, placeFeatures, pointAt, pointFeature, prepareTrack, stopFeatures, trackEnds, trackFeatures, trackLines,
  trailFeatures, truckFeatures,
} from './features.ts';
import type { StopProps, TrackLine } from './features.ts';
import { approxMeters, boundsOf, metersPerPixel } from './geo.ts';
import type { LatLon } from './geo.ts';
import { addTruckIcons } from './icons.ts';
import { guideColor, LAYER, ONLY_ICONS, ONLY_MODELS, SOURCE, TRAIL, glowOpacity, lineWidthAt, overlayLayers, overlaySources } from './overlay.ts';
import type { SourceId } from './overlay.ts';
import { addBaseIcons, poiFeatures, showPoiArt } from './pois.ts';
import { addPlaceIcons, describePlace } from './place-icons.ts';
import { BUILDINGS_3D, FIRST_PLACE_LABEL, HOUSES_3D, REFERENCES, SHOPS, STYLE_URL, fleetStyle, plainStyle, resolveStyle, usesOwnServer } from './styles.ts';
import { Quality } from './quality.ts';
import { MODEL_DOT_PX, MODEL_STEM_PX, fitPadding, layoutTags } from './tag-layout.ts';
import type { TagPlacement } from './tag-layout.ts';
import { TruckTags, isOnTag } from './tags.ts';
import { FLOW_PX, TrailLight } from './trail-light.ts';
import { MAX_GROUP_ZOOM, groupTrucks } from './truck-groups.ts';
import type { TruckGroup } from './truck-groups.ts';
// Solo el tipo: three se baja aparte, mientras carga el mapa base.
import type { TruckFrame, TruckItem, TruckLayer } from './truck-layer.ts';
import { TruckMotion } from './truck-motion.ts';
import { TrailBook, lastMeters } from './truck-path.ts';
import type { Pt } from './truck-path.ts';
import { FAR_PX, leanRad, truckScale } from './truck-scale.ts';
import { TRUCK_STATUS, truckStatus } from './truck-status.ts';
import type { FleetMapHandle, FleetMapProps, LiveTruck, MapPadding, PoiPoint, TruckSize } from './types.ts';

setWorkerUrl(workerUrl);
// Permite que el estilo del servidor propio use fuentes `pmtiles://https://…`.
if (usesOwnServer) addProtocol('pmtiles', new Protocol().tile);

/** Oeste, sur, este, norte. */
const PARAGUAY: [number, number, number, number] = [-62.65, -27.61, -54.25, -19.28];
const STYLE_TIMEOUT_MS = 15_000;
/** Al seguir un camión se ve la calle por la que va. */
const FOLLOW_ZOOM = 15.5;
/** Con cuánta fuerza la cámara se endereza detrás del camión. */
const TURN_PULL = 2.4;
/** Más lejos que esto en pantalla, la cámara vuela en vez de arrastrarse por el mapa. */
const FLY_PX = 1500;
/** Con camiones en movimiento se dibuja en cada cuadro. Si la placa no da ni con menos nitidez, uno de cada dos (quality.ts). */
const CALM_FRAME_MS = 30;
/** Chapas, marcas y reparto de fichas: van por el worker. Se rehacen cuando un camión a 90 km/h avanza un píxel. */
const LABEL_MS = { min: 100, max: 1000 };
const labelMs = (mpp: number) => Math.min(LABEL_MS.max, Math.max(LABEL_MS.min, (mpp / 25) * 1000));
const VIEW_MS = 100;
/** Recorridos: van debajo de los lugares y de los nombres. */
const UNDER_POIS: ReadonlySet<string> = new Set([SOURCE.trails, SOURCE.track, SOURCE.progress, SOURCE.guide]);
/** Vacías la mayor parte del tiempo. El mapa pide y procesa teselas de cada fuente a la vista, tenga datos o no: sin datos se esconden. */
const OFTEN_EMPTY: ReadonlySet<string> = new Set([SOURCE.stops, SOURCE.track, SOURCE.progress, SOURCE.ends, SOURCE.accuracy, SOURCE.pois, SOURCE.guide]);
const VOLUMES = [BUILDINGS_3D, HOUSES_3D];
const PITCH_3D = 55;
/** Siguiendo a un camión se mira más hacia adelante. */
const PITCH_FOLLOW = 60;
/** Y el camión queda más abajo, para ver la ruta que viene: parte del alto libre que se deja arriba. */
const ROOM_AHEAD = 0.45;
const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
const EMPTY = collection<never, never>([]);

const LOCALE = {
  'AttributionControl.ToggleAttribution': 'Mostrar u ocultar los créditos',
  'Map.Title': 'Mapa de la flota',
  'Popup.Close': 'Cerrar',
};

export type EngineProps = Omit<FleetMapProps, 'className' | 'ref'>;

export interface MapStatus {
  /** El mapa no se puede dibujar en absoluto. */
  fatal: string | null;
  /** El mapa funciona, pero falta algo que el usuario tiene que saber. */
  notice: string | null;
  canRetry: boolean;
}
export const INITIAL_STATUS: MapStatus = { fatal: null, notice: null, canRetry: false };

type BaseState = 'OK' | 'SIN_ESTILO' | 'SIN_TESELAS';

/** Dueño de la instancia de MapLibre. React solo le pasa propiedades y muestra su estado. */
export class FleetMapEngine implements FleetMapHandle {
  readonly #map: MapLibreMap;
  #onStatus: (s: MapStatus) => void;
  readonly #motion = new TruckMotion();
  readonly #reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  readonly #abort = new AbortController();
  readonly #popup = new Popup({ closeButton: true, maxWidth: '260px' });
  readonly #tags: TruckTags;
  #pin: Marker | null = null;
  #me: Marker | null = null;
  #veil: HTMLCanvasElement | null = null;
  #baseStyle: StyleSpecification | null = null;
  #props: EngineProps;
  #track: TrackLine | null = null;
  /** El estilo cargó y las capas propias están puestas. */
  #ready = false;
  #styleRequest: AbortController | null = null;
  #base: BaseState = 'OK';
  #contextLost = false;
  #frame = 0;
  #lastFrame = 0;
  readonly #quality = new Quality(window.devicePixelRatio);
  #lastLabels = 0;
  readonly #book = new TrailBook();
  #TruckLayer: typeof TruckLayer | null = null;
  /** null = todavía no cargó o esta placa de video no pudo: se usan los íconos. */
  #models: TruckLayer | null = null;
  /** Camiones sueltos (los que no están en un grupo), con lo que no cambia de un cuadro a otro. */
  #cast: Omit<TruckItem, 'at' | 'facing' | 'tail'>[] = [];
  #groups: TruckGroup[] = [];
  /** Hora del último cuadro 3D: las fichas usan la misma para ir pegadas al camión. */
  #now = 0;
  /** Lo último dibujado: si no cambió, no se vuelve a mandar a la GPU. */
  #drawn = '';
  /** Camiones con ficha: su punto lo dibuja la ficha y salen de la capa de la GPU, así van siempre juntos. */
  #placements: TagPlacement[] = [];
  /** Camión señalado con el puntero o el foco. */
  #pointed: string | null = null;
  #pointTimer = 0;
  #viewTimer = 0;
  /** Capas de cada fuente que se esconde sin datos, y si ahora se ven. */
  readonly #optional = new Map<string, { layers: string[]; shown: boolean }>();
  readonly #light = new TrailLight();
  /** Camiones con luz en su recorrido. */
  #flowIds: ReadonlySet<string> = new Set();
  /** Cuándo y a qué zoom se midió la luz. */
  #flowCut = { at: 0, zoom: 0 };
  /** Camión cuyo recorrido ya se dibujó de a poco. */
  #revealed: string | null = null;
  #poiFade: gsap.core.Tween | null = null;
  /** La vista es la inicial y nadie la tocó: si cambia el espacio libre, se vuelve a encuadrar. */
  #atHome = true;
  #lastView = '';
  /** Camión elegido con un clic en el propio mapa: ya está a la vista y no hay que mover la cámara. */
  #clicked: string | null = null;
  #focusPending = false;
  #chaseFrame = 0;
  #chaseAt = 0;

  /** Lanza GPUInitializationError si el navegador no tiene WebGL2. */
  constructor(container: HTMLElement, props: EngineProps, onStatus: (s: MapStatus) => void) {
    this.#props = props;
    this.#onStatus = onStatus;
    this.#map = new MapLibreMap({
      container, minZoom: 3, maxZoom: 19, locale: LOCALE, pixelRatio: this.#quality.ratio,
      // La atribución de OpenStreetMap es obligatoria: queda siempre desplegada, en chico (map.css).
      attributionControl: {
        compact: false,
        // El servidor propio puede no declararla en sus teselas.
        ...(usesOwnServer ? { customAttribution: '© <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } : {}),
      },
    });
    const map = this.#map;
    map.on('style.load', () => this.#install());
    map.on('click', (e) => this.#onClick(e));
    map.on('error', (e) => {
      const { sourceId } = e as unknown as { sourceId?: string };
      if (sourceId && !sourceId.startsWith('alas-')) this.#setBase('SIN_TESELAS');
      console.error('[mapa]', e.error);
    });
    map.on('sourcedata', (e) => {
      // Volvió a llegar una tesela del mapa base.
      if (this.#base === 'SIN_TESELAS' && e.tile && !e.sourceId.startsWith('alas-')) this.#setBase('OK');
    });
    map.on('render', () => { this.#watch(); if (this.#models && this.#now) this.#placeTags(this.#now, !this.#map.isMoving() && !this.#motion.isMoving(this.#now)); });
    map.on('webglcontextlost', () => {
      this.#ready = false;
      this.#contextLost = true;
      // Lo que tenía en la GPU se perdió: se arma de nuevo cuando vuelve el estilo.
      this.#models?.dispose();
      this.#models = null;
      this.#light.dispose();
      this.#revealed = null;
      this.#report();
    });
    map.on('webglcontextrestored', () => { this.#contextLost = false; this.#report(); });
    map.on('mousemove', (e) => { if (!isOnTag(e.originalEvent.target)) this.#onHover(e); });
    // Pasar del mapa a una ficha también sale del lienzo.
    map.on('mouseout', (e) => { if (!isOnTag(e.originalEvent.relatedTarget)) this.#point(null); });
    map.on('move', () => this.#onMove());
    map.on('moveend', () => { this.#drawTrucks(); this.#reportView(); });
    map.on('resize', () => this.#applyPadding());
    map.on('movestart', (e) => { if (e.originalEvent) this.#atHome = false; });
    map.on('dragstart', (e) => { if (e.originalEvent && this.#props.follow) { this.#dragged = true; this.#props.onFollowEnd?.(); } });
    // Correr el relleno durante el arrastre lo cortaría.
    map.on('dragend', () => { if (this.#dragged) this.#lookAhead(false); });
    map.on('rotatestart', (e) => { if (e.originalEvent) this.#headUp = false; });
    this.#tags = new TruckTags(map.getCanvasContainer(), { onSelect: (id) => this.#select(id), onPoint: (id) => this.#point(id) });
    const { signal } = this.#abort;
    document.addEventListener('visibilitychange', () => this.#onVisibility(), { signal });
    window.addEventListener('online', () => { if (this.#base !== 'OK') this.retry(); }, { signal });

    this.#track = props.track && prepareTrack(props.track);
    this.#receiveTrucks();
    this.#receiveTrails();
    this.#focusPending = props.selectedTruckId !== null;
    this.#updateCursor();
    if (props.threeD) map.jumpTo({ pitch: PITCH_3D });
    this.#applyPadding();
    if (props.track) this.#fitTrack(false);
    this.#drawPin(); this.#drawMe();
    void this.#loadStyle();
    import('./truck-layer.ts').then((m) => { this.#TruckLayer = m.TruckLayer; this.#addModels(); }, (error: unknown) => { console.error('[mapa]', error); });
  }

  /** Otra pantalla se queda con este mapa, ya armado. */
  adopt(props: EngineProps, onStatus: (s: MapStatus) => void): void { this.#onStatus = onStatus; this.#report(); this.update(props); }

  update(next: EngineProps): void {
    const prev = this.#props;
    this.#props = next;
    // Primero el espacio libre: los movimientos de cámara que siguen ya lo tienen en cuenta.
    if (!samePadding(next.padding, prev.padding)) this.#applyPadding();
    if (next.trucks !== prev.trucks) this.#receiveTrucks();
    if (next.selectedTruckId !== prev.selectedTruckId) {
      this.#focusPending = next.selectedTruckId !== null && next.selectedTruckId !== this.#clicked;
      this.#clicked = null;
    }
    const picking = Boolean(next.onPickLocation) !== Boolean(prev.onPickLocation);
    const track = next.track !== prev.track;
    const firstId = this.#track?.valid[0]?.point.id;
    if (track) this.#track = next.track && prepareTrack(next.track);
    if (track || next.trails !== prev.trails || next.selectedTruckId !== prev.selectedTruckId) this.#receiveTrails();
    if (track || next.trails !== prev.trails || next.trucks !== prev.trucks || next.selectedTruckId !== prev.selectedTruckId || next.tags !== prev.tags || picking) {
      this.#drawTrucks();
      this.#focusSelected();
    }
    const following = Boolean(next.follow) && next.selectedTruckId !== null;
    if (!following && !this.#dragged) this.#lookAhead(false);
    if (next.follow && (!prev.follow || next.selectedTruckId !== prev.selectedTruckId)) this.#closeIn(); else if (next.follow && (next.trucks !== prev.trucks || next.trails !== prev.trails || track)) this.#chase();
    if (prev.follow && prev.selectedTruckId !== null && (!next.follow || next.selectedTruckId === null)) this.#straighten(next.selectedTruckId === prev.selectedTruckId);
    if (next.trucks !== prev.trucks) this.#drawFlow();
    if (next.pois !== prev.pois) { this.#set(SOURCE.pois, () => poiFeatures(next.pois ?? [])); void this.#solidPois(); this.#fadePois(); }
    if (next.guide !== prev.guide) this.#receiveGuide(prev.guide?.key ?? null);
    if (next.pin?.lat !== prev.pin?.lat || next.pin?.lon !== prev.pin?.lon) this.#drawPin();
    if (next.me?.lat !== prev.me?.lat || next.me?.lon !== prev.me?.lon) this.#drawMe();
    if (next.places !== prev.places) { this.#set(SOURCE.places, () => placeFeatures(next.places)); void this.#drawHome(); }
    if (next.stops !== prev.stops) { this.#popup.remove(); this.#set(SOURCE.stops, () => stopFeatures(next.stops)); }
    if (track) {
      this.#drawTrack();
      // Un viaje en curso manda el recorrido cada vez más largo: la cámara se mueve solo cuando es otro.
      if (this.#track?.valid[0]?.point.id !== firstId) this.#fitTrack();
    }
    if (track || next.playbackAt !== prev.playbackAt || next.playbackSize !== prev.playbackSize) this.#drawPlayback();
    if (next.threeD !== prev.threeD) this.#applyThreeD();
    if (next.styleId !== prev.styleId) void this.#loadStyle();
    if (picking) this.#updateCursor();
  }

  // ───────── Órdenes de la pantalla ─────────

  zoomIn(): void { this.#zoomBy(1); }
  zoomOut(): void { this.#zoomBy(-1); }
  /** Con un camión elegido a la vista, el zoom lo centra en la parte libre: acercarse no lo saca de la pantalla ni lo deja bajo el panel. */
  #zoomBy(step: number): void {
    const { selectedTruckId } = this.#props;
    const p = selectedTruckId === null ? null : this.#motion.position(selectedTruckId, performance.now());
    const center = p && this.#map.getBounds().contains(p) ? { center: p } : {};
    this.#camera().easeTo({ zoom: this.#map.getZoom() + step, duration: 250, ...center });
  }
  rotate(deg: number): void { this.#headUp = false; this.#camera().easeTo({ bearing: this.#map.getBearing() + deg, duration: 350 }); }
  resetNorth(): void { this.#camera().easeTo({ bearing: 0, duration: 350 }); }
  home(duration = 900): void { this.#lookAhead(false); this.#atHome = true; this.#map.fitBounds(PARAGUAY, { padding: 24, bearing: 0, duration }); }
  arrive(lat: number, lon: number, zoom: number): Promise<{ x: number; y: number }> {
    const map = this.#camera(), started = performance.now();
    let drawn = 0;
    const count = () => { drawn = this.#ready && map.areTilesLoaded() ? drawn + 1 : 0; };
    map.on('render', count);
    map.jumpTo({ center: [lon, lat], zoom });
    return new Promise((done) => {
      // Con camiones en marcha el mapa nunca queda quieto: alcanza con que estén las teselas, o con haber esperado bastante.
      const look = () => {
        if (this.#abort.signal.aborted) { clearInterval(timer); return; }
        // Recién puesto el estilo todavía no pidió nada y parece completo: se piden varios cuadros seguidos.
        if (drawn < 4 && performance.now() - started < 600) { map.triggerRepaint(); return; }
        clearInterval(timer); map.off('render', count);
        const p = map.project([lon, lat]), box = map.getContainer().getBoundingClientRect();
        done({ x: box.left + p.x, y: box.top + p.y });
      };
      const timer = window.setInterval(look, 60);
    });
  }
  /** Avisa cuando el mapa quedó quieto y completo, o al pasar `ms`. */
  rested(ms: number): Promise<void> { return new Promise((done) => { const end = () => { clearTimeout(timer); done(); }, timer = window.setTimeout(end, ms); this.#map.once('idle', end); }); }
  flyTo(lat: number, lon: number, zoom = Math.max(this.#map.getZoom(), 12)): void { this.#lookAhead(false); this.#camera().flyTo({ center: [lon, lat], zoom, duration: 1200 }); }
  fitTrucks(duration = 900): void {
    const box = boundsOf(this.#props.trucks.map((t) => ({ lat: t.lat ?? NaN, lon: t.lon ?? NaN })));
    if (!box) return this.home(duration);
    // Lugar arriba para las fichas de los camiones del borde.
    const { clientWidth, clientHeight } = this.#map.getContainer();
    const own = this.#map.getPadding();
    const free = { width: clientWidth - (own.left ?? 0) - (own.right ?? 0), height: clientHeight - (own.top ?? 0) - (own.bottom ?? 0) };
    this.#camera().fitBounds(box, { padding: fitPadding({ top: 180, right: 110, bottom: 40, left: 110 }, free.width, free.height, 80), maxZoom: 13, bearing: this.#map.getBearing(), duration });
  }

  /** Vuelve a pedir el mapa base. */
  retry(): void {
    void this.#loadStyle();
  }

  destroy(): void {
    this.#abort.abort();
    this.#styleRequest?.abort();
    cancelAnimationFrame(this.#frame);
    cancelAnimationFrame(this.#chaseFrame);
    clearTimeout(this.#pointTimer);
    clearTimeout(this.#viewTimer);
    this.#poiFade?.kill();
    this.#guideTween?.kill();
    this.#ready = false;
    this.#popup.remove();
    this.#tags.destroy();
    this.#models?.dispose();
    this.#models = null;
    this.#light.dispose();
    // Libera el contexto WebGL, los workers sin uso y los eventos del mapa.
    this.#map.remove();
  }

  // ───────── Mapa base ─────────

  async #loadStyle(): Promise<void> {
    this.#styleRequest?.abort();
    const request = new AbortController();
    this.#styleRequest = request;
    const { id } = resolveStyle(this.#props.styleId);
    let style: StyleSpecification;
    let base: BaseState = 'OK';
    try {
      if (!this.#baseStyle) {
        const res = await fetch(STYLE_URL, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(STYLE_TIMEOUT_MS)]) });
        if (!res.ok) throw new Error(`HTTP ${res.status} al pedir ${STYLE_URL}`);
        this.#baseStyle = (await res.json()) as StyleSpecification;
      }
      style = fleetStyle(this.#baseStyle, id, this.#props.threeD);
    } catch (error) {
      if (request.signal.aborted) return;
      console.error('[mapa]', error);
      style = plainStyle(id);
      base = 'SIN_ESTILO';
    }
    if (this.#ready && !this.#reducedMotion.matches && !document.hidden) await this.#freeze();
    if (request.signal.aborted) return;
    this.#ready = false;
    // Se saca antes para conservar lo que ya está en la GPU; #install la vuelve a poner.
    for (const layer of [this.#models, this.#light]) if (layer && this.#map.getLayer(layer.id)) this.#map.removeLayer(layer.id);
    this.#map.setStyle(style, { diff: false });
    this.#setBase(base);
    this.#thaw();
  }

  /** Deja una foto del mapa encima mientras carga el estilo nuevo: el día pasa a noche fundiéndose, sin parpadeo. */
  async #freeze(): Promise<void> {
    const map = this.#map, src = map.getCanvas();
    await new Promise<void>((done) => {
      // Lo dibujado solo se puede copiar dentro del mismo cuadro.
      const timer = window.setTimeout(done, 400);
      map.once('render', () => {
        clearTimeout(timer);
        const copy = document.createElement('canvas');
        copy.width = src.width; copy.height = src.height;
        copy.getContext('2d')?.drawImage(src, 0, 0);
        copy.className = 'alas-veil';
        this.#veil?.remove();
        this.#veil = copy;
        src.after(copy);
        done();
      });
      map.triggerRepaint();
    });
  }

  #thaw(): void {
    const veil = this.#veil;
    if (!veil) return;
    let gone = false;
    const lift = () => { if (gone) return; gone = true; gsap.to(veil, { opacity: 0, duration: 1.1, ease: 'power1.inOut', onComplete: () => { veil.remove(); if (this.#veil === veil) this.#veil = null; } }); };
    this.#map.once('idle', lift);
    // Con camiones en marcha el mapa nunca queda quieto.
    window.setTimeout(lift, 1300);
  }

  /** Cambiar de estilo borra fuentes, capas e íconos propios: se vuelven a poner sobre el nuevo. */
  #install(): void {
    const map = this.#map;
    addTruckIcons(map);
    addBaseIcons(map, this.#night);
    addPlaceIcons(map, this.#night);
    for (const [id, source] of Object.entries(overlaySources())) if (!map.getSource(id)) map.addSource(id, source);
    this.#optional.clear();
    for (const layer of overlayLayers(this.#night)) {
      const source = 'source' in layer ? layer.source as string : '';
      if (OFTEN_EMPTY.has(source)) this.#optional.set(source, { layers: [...(this.#optional.get(source)?.layers ?? []), layer.id], shown: true });
      if (map.getLayer(layer.id)) continue;
      // Los puntos útiles van debajo de los nombres: si no entran los dos, gana la ciudad. Los recorridos, debajo de los puntos.
      const under = layer.id === LAYER.poi ? FIRST_PLACE_LABEL : layer.type === 'line' && UNDER_POIS.has(layer.source as string) ? LAYER.poi : null;
      map.addLayer(layer, under && map.getLayer(under) ? under : undefined);
    }
    for (const id of VOLUMES) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', this.#props.threeD ? 'visible' : 'none');
    this.#light.night = this.#night;
    if (!map.getLayer(this.#light.id)) map.addLayer(this.#light, LAYER.poi);
    this.#ready = true;
    this.#addModels();
    this.#drawn = '';
    this.#drawTrails();
    this.#guideTween?.kill(); this.#guide.k = this.#props.guide ? 1 : 0; this.#guide.o = 1; this.#setGuide(); this.#paintGuide();
    if (this.#light.revealing) this.#hideTrack();
    this.#set(SOURCE.pois, () => poiFeatures(this.#props.pois ?? []));
    void this.#solidPois();
    this.#set(SOURCE.places, () => placeFeatures(this.#props.places));
    void this.#drawHome();
    this.#set(SOURCE.stops, () => stopFeatures(this.#props.stops));
    this.#drawTrack();
    this.#drawPlayback();
    this.#drawTrucks();
    this.#focusSelected();
  }

  get #night(): boolean { return resolveStyle(this.#props.styleId).id === 'oscuro'; }

  /** Pone los modelos debajo de los grupos y las chapas. Si no se puede, quedan los íconos. */
  #addModels(): void {
    const map = this.#map;
    if (this.#abort.signal.aborted || !this.#ready) return;
    if (this.#TruckLayer) {
      this.#models ??= new this.#TruckLayer((): TruckFrame => this.#frame3d(), (error) => {
        console.error('[mapa]', error);
        // Puede avisar en medio de un cuadro: se saca después.
        queueMicrotask(() => {
          const failed = this.#models;
          if (!failed) return;
          this.#models = this.#TruckLayer = null;
          if (map.getLayer(failed.id)) map.removeLayer(failed.id);
          failed.dispose();
          this.#showModels(false);
        });
      });
      if (!map.getLayer(this.#models.id)) map.addLayer(this.#models, LAYER.cluster);
    }
    this.#showModels(this.#models !== null);
  }

  #showModels(on: boolean): void {
    if (!this.#ready) return;
    for (const id of ONLY_ICONS) this.#map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
    for (const id of ONLY_MODELS) this.#map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    this.#drawn = '';
    this.#drawTrucks();
  }

  #applyThreeD(): void {
    const { threeD } = this.#props;
    for (const id of VOLUMES) if (this.#ready && this.#map.getLayer(id)) this.#map.setLayoutProperty(id, 'visibility', threeD ? 'visible' : 'none');
    this.#camera().easeTo({ pitch: threeD ? PITCH_3D : 0, bearing: threeD ? this.#map.getBearing() : 0, duration: 600 });
  }

  /** El relleno queda puesto en la cámara y todos los encuadres lo respetan. Ponerlo no mueve lo que se está viendo. */
  #applyPadding(): void {
    const { clientWidth: width, clientHeight: height } = this.#map.getContainer();
    const padding = fitPadding(this.#props.padding ?? NO_PADDING, width, height);
    if (this.#ahead) padding.top += (height - padding.top - padding.bottom) * ROOM_AHEAD;
    this.#map.getContainer().style.setProperty('--map-pad-right', `${padding.right}px`);
    if (this.#atHome) {
      this.#map.jumpTo({ padding });
      this.#map.fitBounds(PARAGUAY, { padding: 24, animate: false });
    } else if (!samePadding(padding, { ...NO_PADDING, ...this.#map.getPadding() })) {
      // En el teléfono la hoja cambia de alto: lo que estaba en el centro sigue en el centro de lo que queda libre.
      if (width < 768) { if (this.#map.isMoving() && !this.#props.follow) { void this.#map.once('moveend', () => { if (!this.#abort.signal.aborted) this.#applyPadding(); }); return; } this.#map.easeTo({ padding, duration: this.#reducedMotion.matches ? 0 : 420 }); return; }
      const center = this.#map.unproject([(padding.left + width - padding.right) / 2, (padding.top + height - padding.bottom) / 2]);
      this.#map.jumpTo({ padding, center });
    }
  }

  /** Para mover la cámara a otro lado que no sea la vista inicial. */
  #camera(): MapLibreMap {
    this.#atHome = false;
    return this.#map;
  }

  #setBase(base: BaseState): void {
    if (base === this.#base) return;
    this.#base = base;
    this.#report();
  }

  #report(): void {
    // map.remove() suelta el contexto WebGL y eso también avisa.
    if (this.#abort.signal.aborted) return;
    const notices = [
      this.#contextLost ? 'Mapa en pausa. Recargá si no vuelve.' : null,
      this.#base === 'SIN_ESTILO' ? 'Mapa base no disponible.' : null,
      this.#base === 'SIN_TESELAS' ? 'Mapa base incompleto.' : null,
    ].filter((n) => n !== null);
    this.#onStatus({ fatal: null, notice: notices.join(' ') || null, canRetry: this.#base !== 'OK' });
  }

  // ───────── Camiones ─────────

  #receiveTrucks(): void {
    const still = document.hidden || this.#reducedMotion.matches || !this.#ready;
    const minMoveM = still ? 0 : 0.5 * metersPerPixel(this.#map.getCenter().lat, this.#map.getZoom());
    const view = this.#map.getBounds();
    // No se anima lo que en pantalla no se vería: menos de medio píxel, o fuera del cuadro.
    const animate = (from: LatLon, to: LatLon) => !still && approxMeters(from, to) > minMoveM && (view.contains(from) || view.contains(to));
    this.#motion.receive(this.#props.trucks, performance.now(), { animate, onPosition: (id, path, known) => this.#book.received(id, path, known) });
    this.#book.keep(new Set(this.#props.trucks.map((t) => t.truckId)));
  }

  /** Une el recorrido del servidor con lo que ya se vio en vivo, y hace que lo que falta se ande por ahí. */
  #receiveTrails(): void {
    const now = performance.now();
    const { trails = [], selectedTruckId } = this.#props;
    // El elegido tiene su recorrido completo: se usa ese, que no está simplificado, para no dibujar dos líneas casi iguales.
    const all = selectedTruckId === null || !this.#track ? trails
      : [...trails.filter((t) => t.truckId !== selectedTruckId), { truckId: selectedTruckId, tripId: '', lines: trackLines(this.#track) }];
    this.#book.setTrails(all, (id) => this.#drawnAt(id, now));
    for (const { truckId } of all) {
      const p = this.#drawnAt(truckId, now);
      if (p) this.#motion.reroute(truckId, this.#book.ahead(truckId, p), now);
      this.#motion.orient(truckId, this.#book.course(truckId));
    }
    this.#drawTrails();
  }

  #drawnAt(id: string, now: number): Pt | null {
    const p = this.#motion.position(id, now);
    return p && [p.lon, p.lat];
  }

  #drawTrails(): void {
    if (!this.#ready) return;
    const id = this.#props.selectedTruckId ?? '';
    this.#map.setFilter(LAYER.trailEdge, ['!=', ['get', 'id'], id]);
    this.#map.setFilter(LAYER.trailOld, ['all', ['!', ['get', 'actual']], ['!=', ['get', 'id'], id]]);
    this.#map.setFilter(LAYER.trail, ['all', ['get', 'actual'], ['!=', ['get', 'id'], id]]);
    for (const layer of [LAYER.trailGlow, LAYER.trailCase, LAYER.trailSelected]) this.#map.setFilter(layer, ['==', ['get', 'id'], id]);
    // Con uno elegido, el resto queda de fondo.
    this.#map.setPaintProperty(LAYER.trail, 'line-opacity', id ? TRAIL.dimmed : TRAIL.opacity);
    this.#map.setPaintProperty(LAYER.trailOld, 'line-opacity', id ? TRAIL.dimmed / 2 : TRAIL.oldOpacity);
    this.#map.setPaintProperty(LAYER.trailEdge, 'line-opacity', id ? 0 : 0.75);
    for (const layer of [LAYER.track, LAYER.trailSelected, LAYER.trailGlow]) this.#map.setPaintProperty(layer, 'line-color', this.#trailColor(true));
    this.#flowCut.at = 0;
    this.#set(SOURCE.trails, () => trailFeatures(this.#book.lines(), () => this.#trailColor(false)));
    this.#drawFlow();
    this.#revealTrail();
  }

  /** Al elegir un camión su recorrido se dibuja desde el inicio hasta donde está. Una vez por elección. */
  #revealTrail(): void {
    const id = this.#props.selectedTruckId;
    if (id === this.#revealed) return;
    if (this.#light.revealing) this.#endReveal();
    if (id === null) { this.#revealed = null; return; }
    // El recorrido puede llegar después que la elección.
    const line = this.#book.lines().find((l) => l.id === id && l.fixed.length > 1);
    if (!line) return;
    this.#revealed = id;
    if (this.#reducedMotion.matches || document.hidden) return;
    // Lo mismo está dibujado debajo con los datos completos: se esconde hasta terminar.
    this.#hideTrack();
    this.#light.reveal([...line.older, line.fixed], () => { if (this.#light.revealing) this.#endReveal(); });
    this.#wake();
  }

  #hideTrack(): void {
    for (const layer of [LAYER.track, LAYER.trackCase, LAYER.trailGlow, LAYER.trailCase, LAYER.trailSelected]) this.#map.setPaintProperty(layer, 'line-opacity', 0);
  }

  #endReveal(): void {
    this.#light.stopReveal();
    if (!this.#ready) return;
    this.#map.setPaintProperty(LAYER.trailGlow, 'line-opacity', glowOpacity(this.#night));
    for (const layer of [LAYER.trackCase, LAYER.trailCase, LAYER.trailSelected]) this.#map.setPaintProperty(layer, 'line-opacity', 1);
    this.#map.setPaintProperty(LAYER.track, 'line-opacity', this.#props.playbackAt === null ? 1 : 0.35);
  }

  /** Destellos que avanzan: sobre el elegido o, sin ninguno elegido, sobre los que están en movimiento. Nadie en marcha: no se piden cuadros. */
  #drawFlow(): void {
    if (!this.#ready) return;
    const { selectedTruckId, trucks } = this.#props;
    const run = !document.hidden && !this.#reducedMotion.matches;
    const ids = new Set(run ? trucks.filter((t) => t.tripId !== null && truckStatus(t) === 'EN_MOVIMIENTO' && (selectedTruckId === null || t.truckId === selectedTruckId)).map((t) => t.truckId) : []);
    // Una posición nueva no la rehace: la luz ya acompaña al camión.
    if (ids.size !== this.#flowIds.size || [...ids].some((id) => !this.#flowIds.has(id))) this.#flowCut.at = 0;
    this.#flowIds = ids;
    this.#cutFlow(performance.now());
    if (this.#light.active) this.#wake();
  }

  /**
   * Los últimos metros de cada recorrido, hasta donde se ve el camión. Sobra largo para alejar el mapa sin que falte: mover la
   * cámara no la rehace. Alcanza con seguir al camión y con los cambios grandes de zoom.
   */
  #cutFlow(now: number): void {
    const zoom = this.#map.getZoom(), px = metersPerPixel(this.#map.getCenter().lat, zoom), cut = this.#flowCut;
    if (now - cut.at < labelMs(px) && Math.abs(zoom - cut.zoom) < 0.8) return;
    this.#flowCut = { at: now, zoom };
    const center = this.#map.getCenter(), near = 4000 * px;
    this.#light.setFlow(this.#book.lines().flatMap(({ id, fixed }, i) => {
      const at = this.#flowIds.has(id) && fixed.length > 1 ? this.#drawnAt(id, now) : null;
      if (!at || approxMeters({ lon: at[0], lat: at[1] }, { lon: center.lng, lat: center.lat }) > near) return [];
      // El desfase sale del orden: cada camión con su ritmo, siempre el mismo.
      return [{ points: lastMeters([...fixed, ...this.#book.tail(id, at).slice(1)], FLOW_PX * px * 1.8, 3 * px), phase: (i * 0.618) % 1 }];
    }));
  }

  /** Pide cuadros mientras haya algo moviéndose. */
  #wake(): void { if (this.#frame === 0 && !document.hidden) this.#frame = requestAnimationFrame(this.#tick); }

  /** Mide si el mapa llega a dibujar a tiempo y, si es la placa la que no da, baja la nitidez. */
  #watch(): void {
    const now = performance.now(), begun = document.timeline.currentTime;
    if (this.#quality.frame(now, typeof begun === 'number' ? now - begun : 0, this.#frame !== 0 || this.#map.isMoving())) window.setTimeout(() => { if (!this.#abort.signal.aborted) this.#map.setPixelRatio(this.#quality.ratio); });
  }

  #trailColor(selected: boolean): string {
    if (selected) return this.#night ? TRAIL.selectedNight : TRAIL.selected;
    return this.#night ? TRAIL.night : TRAIL.color;
  }

  /** Los lugares en 3D se dibujan recién cuando se prende una capa. Sin ellos quedan los planos. */
  async #solidPois(): Promise<void> {
    if (!this.#props.pois?.length) return;
    const night = this.#night;
    try {
      const { poiArt } = await import('./poi-art.ts');
      if (this.#ready && night === this.#night && !this.#abort.signal.aborted) showPoiArt(this.#map, LAYER.poi, poiArt(night));
    } catch (error) { console.error('[lugares 3D]', error); }
  }

  /** La casa de ALAS, con su marca. */
  async #drawHome(): Promise<void> {
    if (!this.#props.places.some((p) => p.kind === 'CENTRAL' && p.active !== false)) return;
    const night = this.#night;
    try {
      const { homeArt, showHome } = await import('./home-art.ts'), art = await homeArt(night);
      if (this.#ready && night === this.#night && !this.#abort.signal.aborted && this.#map.getLayer(LAYER.home)) showHome(this.#map, art);
    } catch (error) { console.error('[casa de ALAS]', error); }
  }

  /** Los puntos de una capa recién prendida bajan hasta su lugar. */
  #fadePois(): void {
    if (this.#reducedMotion.matches || !this.#ready) return;
    this.#poiFade?.kill();
    const o = { k: 0 };
    this.#poiFade = gsap.to(o, { k: 1, duration: 0.95, ease: 'bounce.out', onUpdate: () => {
      if (!this.#ready) return;
      this.#map.setPaintProperty(LAYER.poi, 'icon-opacity', ['interpolate', ['linear'], ['zoom'], 8, 0, 8.6, Math.min(1, o.k * 1.6)]);
      this.#map.setPaintProperty(LAYER.poi, 'icon-translate', [0, -22 * (1 - o.k)]);
    } });
  }

  // ───────── Trayecto hasta el destino ─────────

  /** Cuánto está dibujado y cuánto se ve. */
  readonly #guide = { k: 0, o: 1 };
  #guideTween: gsap.core.Timeline | null = null;
  #paintGuide = (): void => {
    if (!this.#ready) return;
    for (const [id, edge] of [[LAYER.guideCase, true], [LAYER.guide, false]] as const) { this.#map.setPaintProperty(id, 'line-gradient', guideColor(this.#guide.k, this.#night, edge)); this.#map.setPaintProperty(id, 'line-opacity', this.#guide.o); }
  };
  #setGuide(): void { const { guide } = this.#props; this.#set(SOURCE.guide, () => (guide && guide.line.length > 1 ? collection([{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: guide.line } }]) : EMPTY)); }
  /** Uno nuevo se dibuja desde el camión hasta el destino: despacio en las primeras cuadras, que es lo que se ve de cerca. Si reemplaza a otro, el anterior primero se desvanece. */
  #receiveGuide(before: string | null): void {
    const key = this.#props.guide?.key ?? null, g = this.#guide;
    if (key === before) { if (!this.#guideTween?.isActive() || g.o === 1) this.#setGuide(); return; }
    this.#guideTween?.kill();
    if (this.#reducedMotion.matches || document.hidden || !this.#ready) { g.k = key ? 1 : 0; g.o = 1; this.#setGuide(); this.#paintGuide(); return; }
    const t = this.#guideTween = gsap.timeline({ onUpdate: this.#paintGuide });
    if (before) t.to(g, { o: 0, duration: 0.3, ease: 'power1.in' });
    t.call(() => { g.k = 0; g.o = 1; this.#setGuide(); this.#paintGuide(); });
    if (key) t.to(g, { k: 1, duration: 1.8, ease: 'expo.in' }, before ? '>' : '>0.15');
  }
  /** Aleja para ver entero lo que falta. */
  at(x: number, y: number): { lat: number; lon: number } { const p = this.#map.unproject([x, y]); return { lat: p.lat, lon: p.lng }; }
  showGuide(): void {
    const box = this.#props.guide && boundsOf(this.#props.guide.line.map(([lon, lat]) => ({ lat, lon })));
    if (!box) return;
    // Es un movimiento pedido: soltar al camión no tiene que devolver la cámara.
    this.#dragged = true;
    this.#lookAhead(false); this.#camera().fitBounds(box, { padding: 60, maxZoom: 16, bearing: 0, pitch: 0, duration: this.#reducedMotion.matches ? 0 : 1300 });
  }

  #drawMe(): void {
    const { me } = this.#props;
    if (!me) { this.#me?.remove(); this.#me = null; return; }
    if (this.#me) { this.#me.setLngLat([me.lon, me.lat]); return; }
    const element = document.createElement('div');
    element.className = 'alas-yo';
    this.#me = new Marker({ element, anchor: 'center' }).setLngLat([me.lon, me.lat]).addTo(this.#map);
  }

  #drawPin(): void {
    this.#pin?.remove();
    this.#pin = null;
    const { pin } = this.#props;
    if (!pin) return;
    const element = document.createElement('div');
    element.className = 'alas-pin';
    element.append(document.createElement('i'), document.createElement('b'));
    this.#pin = new Marker({ element, anchor: 'center' }).setLngLat([pin.lon, pin.lat]).addTo(this.#map);
  }

  /** Reparte fichas y grupos, y manda a la GPU lo que cambió. Sin cambios no toca nada. */
  #drawTrucks(): void {
    if (!this.#ready || document.hidden) return;
    const now = performance.now();
    this.#lastLabels = now;
    if (this.#flowIds.size > 0) this.#cutFlow(now);
    const { selectedTruckId, trucks } = this.#props;
    this.#layoutTags(now);
    const tagged = new Set(this.#placements.map((p) => p.id));
    const free = trucks.flatMap((t) => {
      const p = tagged.has(t.truckId) || t.truckId === selectedTruckId ? null : this.#motion.target(t.truckId);
      return p ? [{ id: t.truckId, ...p }] : [];
    });
    const { groups, single } = groupTrucks(free, this.#map.getZoom(), trucks.flatMap((t) => (tagged.has(t.truckId) || t.truckId === selectedTruckId ? this.#motion.target(t.truckId) ?? [] : [])));
    const alone = new Set(single);
    this.#groups = groups;
    this.#cast = trucks.filter((t) => alone.has(t.truckId) || tagged.has(t.truckId) || t.truckId === selectedTruckId).map((t) => this.#castOf(t));

    // La chapa se mueve de a un píxel: menos que eso no vale otro viaje al worker.
    const grid = this.#models ? (512 * 2 ** this.#map.getZoom()) / 360 : 1e7;
    const snap = (v: number) => Math.round(v * grid) / grid;
    const features = truckFeatures(trucks.filter((t) => !tagged.has(t.truckId) && (alone.has(t.truckId) || t.truckId === selectedTruckId)), (id) => {
      const p = this.#motion.position(id, now);
      return p && { ...p, lat: snap(p.lat), lon: snap(p.lon) };
    });
    const failing = new Set(trucks.filter((t) => ['SIN_CONEXION', 'SIN_SENAL_GPS'].includes(truckStatus(t))).map((t) => t.truckId));
    const accuracy = trucks.find((t) => t.truckId === selectedTruckId)?.accuracyM ?? null;
    const center = selectedTruckId === null ? null : this.#motion.position(selectedTruckId, now);
    const signature = JSON.stringify([selectedTruckId, accuracy, center, features, groups, this.#cast, this.#cast.map((t) => this.#motion.position(t.id, now))]);
    if (signature !== this.#drawn) {
      this.#drawn = signature;
      this.#set(SOURCE.trucks, () => collection<GeoJSON.Point, object>([...features.filter((f) => f.properties.id !== selectedTruckId), ...groupFeatures(groups, (id) => failing.has(id))]));
      this.#set(SOURCE.selected, () => collection(features.filter((f) => f.properties.id === selectedTruckId)));
      this.#set(SOURCE.accuracy, () => collection(center ? accuracyFeature(center, accuracy) : []));
      if (this.#models) this.#map.triggerRepaint();
    }
    if (this.#motion.isMoving(now)) this.#wake();
  }

  #castOf(t: LiveTruck): Omit<TruckItem, 'at' | 'facing' | 'tail'> {
    const status = truckStatus(t);
    const noGps = t.gpsState === 'SIN_SENAL' || t.gpsState === 'DESCONOCIDO';
    const selected = t.truckId === this.#props.selectedTruckId;
    return {
      id: t.truckId, size: t.size ?? 'GRANDE', selected, off: noGps || status === 'SIN_CONEXION', lit: t.tripId !== null && !noGps && status !== 'SIN_CONEXION', stopped: t.tripId !== null && t.stopped,
      // Faltan GPS e internet a la vez: base gris con borde rojo.
      fill: TRUCK_STATUS[status].color, ring: noGps ? TRUCK_STATUS.SIN_SENAL_GPS.color : TRUCK_STATUS[status].color,
      tailColor: this.#trailColor(selected), tailPx: lineWidthAt(selected ? TRAIL.selectedWidth : TRAIL.width, this.#map.getZoom()),
      tailEdge: this.#night ? '#0B1830' : '#ffffff', tailEdgePx: (selected ? 3.5 : 2.5) * Math.min(1, lineWidthAt(1, this.#map.getZoom())),
    };
  }

  /** Lo que la capa 3D dibuja en este cuadro. */
  #frame3d(): TruckFrame {
    // La misma hora que usa la cámara en este cuadro: con dos relojes, el camión tiembla al seguirlo.
    const clock = document.timeline.currentTime, now = typeof clock === 'number' ? clock : performance.now();
    this.#now = now;
    const items = this.#cast.flatMap((t): TruckItem[] => {
      const p = this.#motion.position(t.id, now);
      if (!p) return [];
      const at: Pt = [p.lon, p.lat];
      return [{ ...t, at, facing: p.facing, tail: this.#book.tail(t.id, at) }];
    });
    const { playbackAt, playbackSize = 'GRANDE' } = this.#props;
    const point = this.#track && playbackAt !== null ? pointAt(this.#track, playbackAt) : null;
    if (point) {
      items.push({
        id: 'reproduccion', size: playbackSize, at: [point.lon, point.lat], facing: courseAt(this.#track!, playbackAt!), fill: '#1479AB', ring: '#0D5B83',
        off: false, lit: true, stopped: false, selected: false, replay: true, tail: [], tailColor: TRAIL.selected, tailPx: 0, tailEdge: '#ffffff', tailEdgePx: 0,
      });
    }
    return { items, now, night: this.#night, still: this.#reducedMotion.matches };
  }

  /** Camión bajo el puntero. Los modelos no son una capa consultable: se compara contra su largo en pantalla. */
  #truckAt(x: number, y: number): string | null {
    const now = performance.now();
    const zoom = this.#map.getZoom();
    const lean = Math.cos(leanRad(this.#map.getPitch()));
    let best: { id: string; d: number } | null = null;
    for (const t of this.#cast) {
      const p = this.#motion.position(t.id, now);
      if (!p) continue;
      const base = this.#map.project([p.lon, p.lat]);
      let d = Math.hypot(base.x - x, base.y - y) - 13;
      if (this.#models && d < 400) {
        const { half, side } = this.#reach(t.size, p.lat, zoom);
        const h = ((p.facing ?? 90) * Math.PI) / 180;
        const nose = this.#map.project([p.lon + (Math.sin(h) * half) / (111_320 * Math.cos((p.lat * Math.PI) / 180)), p.lat + (Math.cos(h) * half) / 111_320]);
        const [dx, dy] = [nose.x - base.x, (nose.y - base.y) * lean];
        // El modelo se levanta del piso: su centro queda un poco más arriba que la posición.
        const [px, py] = [x - base.x, y - base.y + side * 0.6];
        const k = Math.max(-1, Math.min(1, (px * dx + py * dy) / Math.max(1, dx * dx + dy * dy)));
        d = Math.hypot(px - dx * k, py - dy * k) - side - 4;
      }
      if (d <= 0 && (!best || d < best.d)) best = { id: t.id, d };
    }
    return best?.id ?? null;
  }

  /** Medio largo en metros y medio ancho en píxeles con que se dibuja a este zoom. */
  #reach(size: TruckSize, lat: number, zoom: number): { half: number; side: number } {
    const mpp = metersPerPixel(lat, zoom);
    const s = truckScale(size, 1 / mpp);
    return { half: (s.lengthPx * mpp) / 2, side: 1.6 * s.across };
  }

  /** Con modelos, pide cuadros y todo lo demás sale del cuadro. Sin ellos, la ficha va en cada cuadro y los íconos por el worker. */
  #tick = (now: number): void => {
    this.#frame = 0;
    const moving = this.#motion.isMoving(now);
    if (!moving && !this.#light.active) {
      this.#drawTrucks();
      return;
    }
    this.#frame = requestAnimationFrame(this.#tick);
    if (!this.#models && moving) this.#placeTags(now, false);
    if (this.#quality.calm(now) && now - this.#lastFrame < CALM_FRAME_MS) return;
    this.#lastFrame = now;
    if (moving && now - this.#lastLabels >= (this.#models ? labelMs(metersPerPixel(this.#map.getCenter().lat, this.#map.getZoom())) : 50)) this.#drawTrucks();
    if (this.#models || this.#light.active) this.#map.triggerRepaint();
  };

  // ───────── Fichas ─────────

  #layoutTags(now: number): void {
    const { trucks, selectedTruckId, onPickLocation, tags = true } = this.#props;
    // Mientras se elige un punto del mapa, las fichas taparían justo lo que hay que tocar.
    if (!tags || onPickLocation) {
      this.#placements = [];
    } else {
      const focused = this.#tags.focusedId;
      const candidates = trucks.flatMap((t) => {
        // Sale solo con el puntero o el foco: el mapa queda limpio.
        const must = t.truckId === this.#pointed || t.truckId === focused;
        const p = this.#screen(t.truckId, now);
        return p ? [{ id: t.truckId, ...p, must, idle: true }] : [];
      });
      const { clientWidth: width, clientHeight: height } = this.#map.getContainer();
      // De cerca el modelo crece y la ficha tiene que subir con él.
      const grow = this.#models ? truckScale('GRANDE', 1 / metersPerPixel(this.#map.getCenter().lat, this.#map.getZoom())).lengthPx / FAR_PX.GRANDE : 1;
      const stem = this.#models ? Math.round(Math.min(170, MODEL_STEM_PX * grow)) : null;
      this.#tags.setStem(stem);
      this.#placements = layoutTags(candidates, {
        width, height, padding: fitPadding(this.#props.padding ?? NO_PADDING, width, height), zoom: this.#map.getZoom(),
        compact: false, up: true, shown: new Map(this.#placements.map((p) => [p.id, p])),
        ...(stem === null ? {} : { stem, dot: Math.min(80, MODEL_DOT_PX * grow) }),
      });
      this.#tags.render(this.#placements, new Map(trucks.map((t) => [t.truckId, t])), selectedTruckId);
      this.#placeTags(now, !this.#map.isMoving() && !this.#motion.isMoving(now));
      return;
    }
    this.#tags.render([], new Map(), null);
  }

  #placeTags(now: number, round: boolean): void {
    this.#tags.place((id) => this.#screen(id, now), round);
  }

  #screen(truckId: string, now: number): { x: number; y: number } | null {
    const p = this.#motion.position(truckId, now);
    if (!p) return null;
    const { x, y } = this.#map.project([p.lon, p.lat]);
    return { x, y };
  }

  #onMove(): void {
    if (!this.#ready) return;
    const now = performance.now();
    this.#placeTags(now, false);
    if (this.#viewTimer !== 0) return;
    this.#viewTimer = window.setTimeout(() => {
      this.#viewTimer = 0;
      this.#drawTrucks();
      this.#reportView();
    }, VIEW_MS);
  }

  #reportView(): void {
    const { onView } = this.#props;
    if (!onView) return;
    const b = this.#map.getBounds();
    const view = { bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as [number, number, number, number], bearing: this.#map.getBearing() };
    const signature = JSON.stringify(view);
    if (signature === this.#lastView) return;
    this.#lastView = signature;
    onView(view);
  }

  /** Al salir espera un instante: entre el punto y la tarjeta hay un hueco que el puntero tiene que poder cruzar. */
  #point(id: string | null): void {
    clearTimeout(this.#pointTimer);
    if (id === this.#pointed) return;
    if (id !== null) {
      this.#pointed = id;
      this.#drawTrucks();
      return;
    }
    this.#pointTimer = window.setTimeout(() => {
      this.#pointed = null;
      this.#drawTrucks();
    }, 180);
  }

  #select(id: string): void {
    if (id !== this.#props.selectedTruckId) this.#clicked = id;
    this.#props.onSelectTruck(id);
  }

  #onVisibility(): void {
    this.#drawFlow();
    if (document.hidden) {
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
      this.#motion.settle();
    } else { this.#drawTrucks(); if (this.#props.follow) this.#chase(); }
  }

  /** Lleva la cámara al camión elegido desde la lista. Espera si todavía no llegó su posición. */
  #focusSelected(): void {
    const { selectedTruckId } = this.#props;
    if (!this.#focusPending || selectedTruckId === null) return;
    const p = this.#motion.position(selectedTruckId, performance.now());
    if (!p) return;
    this.#focusPending = false;
    if (this.#props.follow) { this.#closeIn(); return; }
    // Con recorrido, de una vez a verlo entero.
    const line = this.#book.lines().find((l) => l.id === selectedTruckId);
    const box = line && line.fixed.length > 1 ? boundsOf([...line.older.flat(), ...line.fixed].map(([lon, lat]) => ({ lat, lon }))) : null;
    if (box) { this.#camera().fitBounds(box, { padding: 60, maxZoom: 15, duration: 900 }); return; }
    // Ni tan lejos que no se ubique, ni tan cerca que no se reconozca la zona.
    this.#camera().easeTo({ center: [p.lon, p.lat], zoom: Math.min(13, Math.max(this.#map.getZoom(), 11)), duration: 900 });
  }

  // ───────── Seguir ─────────

  /** Gira el mapa para que la ruta quede de frente. Si la persona lo gira a mano, se respeta. */
  #headUp = true;
  /** Grados por segundo que viene girando la cámara. */
  #spin = 0;
  #ahead = false;
  #dragged = false;

  /** Se pone detrás del camión, mirando hacia donde va, y desde ahí lo acompaña. */
  #closeIn(): void {
    const { selectedTruckId } = this.#props;
    const p = selectedTruckId === null ? null : this.#motion.position(selectedTruckId, performance.now());
    if (!p) return;
    this.#focusPending = false;
    this.#headUp = true;
    this.#dragged = false;
    this.#lookAhead(true);
    const to = { center: [p.lon, p.lat] as Pt, zoom: Math.max(this.#map.getZoom(), FOLLOW_ZOOM), bearing: p.facing ?? this.#map.getBearing(), pitch: this.#props.threeD ? PITCH_FOLLOW : 0 };
    // De lejos vuela y baja hasta quedar detrás; de cerca alcanza con correrse.
    const far = to.zoom - this.#map.getZoom() > 2 || !this.#map.getBounds().contains(to.center);
    if (this.#reducedMotion.matches) this.#camera().jumpTo(to); else if (far) this.#camera().flyTo({ ...to, duration: 2600, essential: true }); else this.#camera().easeTo({ ...to, duration: 1400 });
    this.#chase();
  }

  #lookAhead(on: boolean): void {
    if (on === this.#ahead) return;
    this.#ahead = on;
    this.#applyPadding();
  }

  /** Al dejar de seguir, el norte vuelve arriba. No si se soltó arrastrando, ni si la cámara ya va a otro lado. */
  #straighten(sameTruck: boolean): void {
    if (this.#dragged || this.#atHome || (!sameTruck && this.#map.isMoving())) return;
    const { selectedTruckId } = this.#props, p = selectedTruckId === null ? null : this.#motion.position(selectedTruckId, performance.now());
    this.#camera().easeTo({ ...(p && { center: [p.lon, p.lat] as Pt }), bearing: 0, pitch: this.#props.threeD ? PITCH_3D : 0, duration: this.#reducedMotion.matches ? 0 : 700 });
  }

  /** Corre la cámara hacia el camión un poco en cada cuadro: sin saltos, aunque la posición llegue cada varios segundos. */
  #chase = (): void => {
    if (this.#chaseFrame !== 0) return;
    this.#chaseAt = performance.now();
    this.#chaseFrame = requestAnimationFrame(this.#chaseStep);
  };

  #chaseStep = (now: number): void => {
    this.#chaseFrame = 0;
    const { follow, selectedTruckId } = this.#props;
    const p = follow && selectedTruckId !== null && !document.hidden ? this.#motion.position(selectedTruckId, now) : null;
    if (!p) return;
    const dt = Math.min(100, Math.max(0, now - this.#chaseAt));
    this.#chaseAt = now;
    let off = 0, turn = 0;
    // Un acercamiento en curso, propio o de la persona, termina primero.
    if (this.#map.isMoving()) { off = Infinity; this.#spin = 0; }
    else {
      const center = this.#map.project(this.#map.getCenter()), at = this.#map.project([p.lon, p.lat]);
      off = Math.hypot(at.x - center.x, at.y - center.y);
      // Apareció en otro lado, como al conectar el GPS: se va hasta ahí de una vez. En metros: inclinado, lo que queda atrás no tiene lugar en pantalla.
      const c = this.#map.getCenter();
      if (approxMeters({ lat: c.lat, lon: c.lng }, p) > FLY_PX * metersPerPixel(p.lat, this.#map.getZoom())) { this.#closeIn(); return; }
      const ease = (ms: number) => (this.#reducedMotion.matches ? 1 : 1 - Math.exp(-dt / ms)), k = ease(320), from = this.#map.getBearing();
      // El giro va más lento que el avance, y empieza y termina de a poco: en las curvas acompaña sin marear.
      if (this.#headUp && p.facing !== null) turn = ((((p.facing - from) % 360) + 540) % 360) - 180; else this.#spin = 0;
      if (Math.abs(turn) < 0.05 && Math.abs(this.#spin) < 0.2) turn = this.#spin = 0;
      const s = dt / 1000, reduced = this.#reducedMotion.matches;
      if (turn) this.#spin += (TURN_PULL * TURN_PULL * turn - 2 * TURN_PULL * this.#spin) * s;
      if (off > 0.08 || turn) this.#camera().jumpTo({ center: this.#map.unproject([center.x + (at.x - center.x) * k, center.y + (at.y - center.y) * k]), bearing: from + (reduced ? turn : this.#spin * s) });
    }
    if (off > 0.08 || turn || this.#motion.isMoving(now)) this.#chaseFrame = requestAnimationFrame(this.#chaseStep);
  };

  // ───────── Recorrido ─────────

  #drawTrack(): void {
    const { selectedTruckId } = this.#props;
    const truck = selectedTruckId === null ? null : this.#drawnAt(selectedTruckId, performance.now());
    this.#set(SOURCE.track, () => (this.#track ? trackFeatures(this.#track, null, truck) : EMPTY));
    this.#set(SOURCE.ends, () => (this.#track ? trackEnds(this.#track, truck !== null) : EMPTY));
  }

  #drawPlayback(): void {
    if (!this.#ready) return;
    const track = this.#track;
    const { playbackAt } = this.#props;
    const point = track && playbackAt !== null ? pointAt(track, playbackAt) : null;
    if (!this.#light.revealing) this.#map.setPaintProperty(LAYER.track, 'line-opacity', playbackAt === null ? 1 : 0.35);
    this.#set(SOURCE.progress, () => (track && playbackAt !== null ? trackFeatures(track, playbackAt) : EMPTY));
    this.#set(SOURCE.playback, () => (point ? collection([pointFeature(point, null)]) : EMPTY));
    if (this.#models) this.#map.triggerRepaint();
    if (point && !this.#map.getBounds().contains(point)) this.#camera().easeTo({ center: [point.lon, point.lat], duration: 300 });
  }

  #fitTrack(animate = true): void {
    if (this.#props.follow) return;
    const box = this.#track && boundsOf(this.#track.valid.map((v) => v.point));
    if (box) this.#camera().fitBounds(box, { padding: 60, maxZoom: 15, duration: animate ? 700 : 0 });
  }

  // ───────── Interacción ─────────

  #onHover(e: MapMouseEvent): void {
    if (!this.#ready || this.#props.onPickLocation || this.#map.isMoving()) return;
    const id = this.#truckAt(e.point.x, e.point.y);
    const hit = id !== null || this.#map.queryRenderedFeatures(e.point, { layers: [LAYER.cluster, LAYER.stop, ...(this.#props.onPickPoi ? [LAYER.poi, ...this.#references()] : [])] }).length > 0;
    this.#map.getCanvas().style.cursor = hit ? 'pointer' : '';
    this.#point(id);
  }

  #onClick(e: MapMouseEvent): void {
    if (isOnTag(e.originalEvent.target)) return;
    const { onPickLocation, onSelectTruck, selectedTruckId, stops } = this.#props;
    if (onPickLocation) {
      const { lat, lng } = e.lngLat.wrap();
      onPickLocation(lat, lng);
      return;
    }
    if (!this.#ready) return;
    const { x, y } = e.point;
    // Un dedo no apunta como un mouse.
    const reach = matchMedia('(pointer: coarse)').matches ? 14 : 4, area: [PointLike, PointLike] = [[x - reach, y - reach], [x + reach, y + reach]];
    const hit = (...layers: string[]) => this.#map.queryRenderedFeatures(area, { layers })[0];

    const truckId = this.#truckAt(x, y);
    if (truckId !== null) {
      this.#select(truckId);
      return;
    }
    const cluster = hit(LAYER.cluster);
    const group = cluster && this.#groups[cluster.properties['grupo'] as number];
    if (group) {
      const box = boundsOf(group.ids.flatMap((id) => this.#motion.target(id) ?? []));
      if (box) this.#camera().fitBounds(box, { padding: 90, maxZoom: MAX_GROUP_ZOOM + 0.2, bearing: this.#map.getBearing(), duration: 700 });
      return;
    }
    const stop = hit(LAYER.stop)?.properties as StopProps | undefined;
    const at = stop && stops[stop.index];
    if (stop && at) {
      this.#popup.setLngLat([at.lon, at.lat]).setDOMContent(stopCard(stop)).addTo(this.#map);
      return;
    }
    const poi = this.#props.onPickPoi && hit(LAYER.poi);
    if (poi && poi.geometry.type === 'Point') {
      const { kind, name, detail } = poi.properties as PoiPoint;
      const [lon, lat] = poi.geometry.coordinates as Pt;
      this.#props.onPickPoi!({ kind, name, detail, lat, lon });
      return;
    }
    // Con un camión elegido, tocar afuera solo lo suelta.
    if (selectedTruckId !== null) { onSelectTruck(null); return; }
    const reference = this.#props.onPickPoi && this.#map.queryRenderedFeatures(area, { layers: this.#references() })[0];
    if (reference?.geometry.type === 'Point') {
      const { class: placeClass, name, 'name:es': spanish } = reference.properties as { class: string; name: string; 'name:es'?: string }, [lon, lat] = reference.geometry.coordinates as Pt;
      this.#props.onPickPoi!({ ...describePlace(placeClass), name: spanish ?? name, lat, lon });
    }
  }

  /** Sin mapa base no están. */
  #references(): string[] { return [REFERENCES, SHOPS].filter((id) => this.#map.getLayer(id)); }

  #updateCursor(): void {
    this.#map.getCanvas().style.cursor = this.#props.onPickLocation ? 'crosshair' : '';
  }

  #set(id: SourceId, data: () => GeoJSON.FeatureCollection): void {
    if (!this.#ready) return;
    const features = data(), group = this.#optional.get(id), shown = features.features.length > 0;
    // Un error del worker ya llega por el evento `error` del mapa.
    this.#map.getSource<GeoJSONSource>(id)?.setData(features).catch(() => {});
    if (!group || group.shown === shown) return;
    group.shown = shown;
    for (const layer of group.layers) this.#map.setLayoutProperty(layer, 'visibility', shown ? 'visible' : 'none');
  }
}

function samePadding(a: MapPadding | undefined, b: MapPadding | undefined): boolean {
  return a === b || (['top', 'right', 'bottom', 'left'] as const).every((k) => Math.abs((a?.[k] ?? 0) - (b?.[k] ?? 0)) < 0.5);
}

/** Con nodos de texto y no con HTML armado: son datos. */
function stopCard(s: StopProps): HTMLElement {
  const card = document.createElement('div');
  card.style.color = '#111827';
  const title = document.createElement('strong');
  title.textContent = s.label;
  card.append(title);
  for (const [name, value] of [['Inicio', s.from], ['Fin', s.to], ['Duración', s.duration]] as const) {
    const row = document.createElement('div');
    row.textContent = `${name}: ${value}`;
    card.append(row);
  }
  return card;
}

export function fatalStatus(error: unknown): MapStatus {
  const fatal = error instanceof GPUInitializationError
    ? 'Este navegador no admite el mapa.'
    : 'No se pudo iniciar el mapa.';
  return { fatal, notice: null, canRetry: false };
}
