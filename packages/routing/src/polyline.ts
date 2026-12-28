/**
 * Decodifica una polilínea codificada (Valhalla usa 6 decimales) a [lon, lat].
 * Devuelve null si está truncada o sale de rango: una geometría rota no se dibuja a medias.
 */
export function decodePolyline(encoded: string, precision = 6): [number, number][] | null {
  const factor = 10 ** precision;
  const out: [number, number][] = [];
  const acc: [number, number] = [0, 0];
  let i = 0;
  while (i < encoded.length) {
    for (const axis of [0, 1] as const) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (i >= encoded.length || shift > 30) return null;
        byte = encoded.charCodeAt(i++) - 63;
        if (byte < 0 || byte > 63) return null;
        result += (byte & 0x1f) * 2 ** shift;
        shift += 5;
      } while (byte >= 0x20);
      acc[axis] += result % 2 === 1 ? -(result + 1) / 2 : result / 2;
    }
    const lat = acc[0] / factor;
    const lon = acc[1] / factor;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    out.push([lon, lat]);
  }
  return out;
}
