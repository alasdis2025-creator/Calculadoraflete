import { fail } from './http.ts';
import { OsrmProvider } from './osrm.ts';
import type { OsrmOptions } from './osrm.ts';
import type { RoutingProvider } from './types.ts';
import { ValhallaProvider } from './valhalla.ts';
import type { ValhallaOptions } from './valhalla.ts';

export type {
  FetchLike, HttpOptions, LatLon, MatchResult, RouteGeometry, RouteResult, RoutingErrorCode, RoutingFailure, RoutingProvider, RoutingSource, TracePoint,
} from './types.ts';
export { OsrmProvider } from './osrm.ts';
export type { OsrmOptions } from './osrm.ts';
export { ValhallaProvider } from './valhalla.ts';
export type { TruckProfile, ValhallaOptions } from './valhalla.ts';

const notConfigured = () => Promise.resolve(fail('NO_CONFIGURADO', 'No hay un motor de rutas configurado. La distancia planificada no está disponible.'));

/** Sin motor instalado no hay distancia de ruta: devuelve siempre el error, nunca una línea recta. */
export const unconfiguredProvider: RoutingProvider = { name: 'NO_CONFIGURADO', route: notConfigured, matchTrace: notConfigured };

export type RoutingConfig = ({ engine: 'VALHALLA' } & ValhallaOptions) | ({ engine: 'OSRM' } & OsrmOptions);

/** Servidores públicos de demostración: no son para producción y recibirían las coordenadas de los viajes. */
const PUBLIC_DEMOS = ['project-osrm.org', 'openstreetmap.de'];

export function createRoutingProvider(config: RoutingConfig | null | undefined): RoutingProvider {
  if (!config) return unconfiguredProvider;
  const url = new URL(config.baseUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('La dirección del motor de rutas tiene que ser http o https.');
  if (PUBLIC_DEMOS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) {
    throw new Error(`${url.hostname} es un servidor público de demostración. Configurá un motor de rutas propio.`);
  }
  return config.engine === 'VALHALLA' ? new ValhallaProvider(config) : new OsrmProvider(config);
}
