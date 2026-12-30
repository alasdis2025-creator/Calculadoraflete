import type { TruckSize } from '../lib/types.ts';

/** Largo de la carga. El abierto lleva barandas bajas en lugar de caja. */
const BOX: Record<TruckSize, number> = { CHICO: 12, GRANDE: 18, ABIERTO: 17 };
const wheel = (x: number) => `M${x - 2.5} 14.300a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0ZM${x - 0.95} 14.300a.95.95 0 1 1 1.900 0a.95.95 0 1 1-1.900 0Z`;
/** Camión de costado en dos tonos: carga suave, cabina y ruedas llenas. La ventana y los ejes son huecos (regla evenodd). Alto 17. */
export function truckGlyph(size: TruckSize): { width: number; paths: { d: string; opacity?: number }[] } {
  const b = BOX[size], w = b + 11, c = b + 1.6;
  return { width: w, paths: [
    ...(size === 'ABIERTO' ? [
      { opacity: 0.6, d: `M2 4.200h${b - 2.4}v1.300H2ZM2 6.300h${b - 2.4}v1.300H2Z` },
      { opacity: 0.38, d: `M.6 8.400h${b}v3.400H.6Z` },
      { d: [0.6, 0.6 + (b - 1.1) / 3, 0.6 + (2 * (b - 1.1)) / 3, b - 0.5].map((x) => `M${x} 6.500h1.100v5.300h-1.100Z`).join('') },
    ] : [{ opacity: 0.38, d: `M2.200 1.400h${b - 3.2}a1.600 1.600 0 0 1 1.600 1.600v8.800H.6V3a1.600 1.600 0 0 1 1.600-1.600Z` }]),
    { d: `M${c} 4.300h3.900a2 2 0 0 1 1.750 1.030l1.850 3.300a2 2 0 0 1 .25.970V12.700a.9.900 0 0 1-.9.900H${c}ZM${c + 1.5} 5.900v2.900h4.700l-1.350-2.420a.95.950 0 0 0-.83-.48Z` },
    { d: `M.6 12.300h${w - 2.2}v1.500H.6Z` }, { d: wheel(5.2) }, { d: wheel(b + 5.6) },
  ] };
}
