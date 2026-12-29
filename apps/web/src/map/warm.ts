import { FleetMapEngine } from './engine.ts';
import type { EngineProps } from './engine.ts';
import type { LiveTruck, MapStyleId } from './types.ts';

/**
 * El mapa del panel se arma escondido mientras la persona está en el ingreso: abrir la placa de video, preparar sus programas
 * y bajar las teselas tarda, y hecho al entrar dejaba el acercamiento congelado. No pide ni guarda nada del sistema: solo el mapa base.
 */
let ready: { box: HTMLDivElement; engine: FleetMapEngine } | null = null;

const EMPTY = { trucks: [], selectedTruckId: null, onSelectTruck: () => {}, places: [], track: null, stops: [], trails: [], playbackAt: null } satisfies Partial<EngineProps>;
/**
 * La placa prepara cada capa la primera vez que tiene algo para dibujar. Estas marcas la obligan a hacerlo con el mapa escondido, y se
 * sacan antes de mostrarlo: no son camiones ni recorridos.
 */
function marks(lat: number, lon: number): Partial<EngineProps> {
  const now = new Date().toISOString();
  const mark = (id: string, at: number, off = false): LiveTruck => ({
    truckId: id, plate: '', providerId: '', providerName: '', driverName: null, tripId: id, tripCode: null, originName: null, destinationName: null, lat: lat + at, lon: lon + at, headingDeg: 45, speedMps: 0, accuracyM: 8, batteryPct: null,
    distanceM: 0, startedAt: now, gpsTime: now, lastContact: now, pendingCount: 0, gpsState: off ? 'SIN_SENAL' as LiveTruck['gpsState'] : 'OK', linkState: 'EN_LINEA', stopped: false,
  });
  const trucks = [mark('a', 0.05), mark('b', 0.0502), mark('c', -0.06), mark('d', 0.09, true)];
  return {
    trucks, trails: trucks.map((t, i) => ({ truckId: t.truckId, tripId: t.truckId, lines: [[[t.lon! - 0.08, t.lat! - 0.03 * i], [t.lon! - 0.03, t.lat! - 0.03], [t.lon!, t.lat!]]] })),
    places: [{ id: 'a', name: 'ALAS', kind: 'CENTRAL', lat, lon, radiusM: 300 }, { id: 'b', name: 'ALAS', kind: 'CLIENTE', lat: lat + 0.03, lon, radiusM: 300 }], pois: [{ kind: 'COMBUSTIBLE', name: '', detail: '', lat, lon: lon + 0.04 }],
  };
}

export async function warmMap(o: { styleId: MapStyleId; threeD: boolean; lat: number; lon: number; zoom: number }): Promise<void> {
  if (ready) return;
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:absolute;inset:0;visibility:hidden';
  // Del tamaño de la ventana, como en el panel: al pasarlo de lugar no hay que volver a dibujarlo.
  const shelf = document.createElement('div');
  shelf.style.cssText = 'position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none;visibility:hidden';
  shelf.className = 'alas-map';
  shelf.append(box); document.body.append(shelf);
  const base: EngineProps = { ...EMPTY, styleId: o.styleId, threeD: o.threeD };
  try {
    const engine = new FleetMapEngine(box, base, () => {});
    ready = { box, engine };
    // Primero el país entero y después ALAS: quedan guardadas las teselas de las dos vistas.
    await engine.rested(4_000);
    const mine = () => ready?.engine === engine;
    if (!mine()) return;
    engine.update({ ...base, ...marks(o.lat, o.lon) });
    await engine.arrive(o.lat, o.lon, o.zoom); await engine.rested(1_800);
    if (mine()) engine.update({ ...base });
  } catch (error) { ready = null; shelf.remove(); throw error; }
}

export function takeMap(): { box: HTMLDivElement; engine: FleetMapEngine } | null {
  const map = ready; ready = null;
  if (map) { const shelf = map.box.parentElement; map.box.removeAttribute('aria-hidden'); queueMicrotask(() => shelf?.remove()); }
  return map;
}
/** Lo que sigue no lleva mapa: se suelta la placa. */
export function dropMap(): void { const map = ready; ready = null; if (map) { const shelf = map.box.parentElement; map.engine.destroy(); shelf?.remove(); } }
