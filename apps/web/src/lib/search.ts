/** Para buscar sin fijarse en acentos ni mayúsculas. */
export const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tight = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
/** Están todas las palabras, en cualquier orden y repartidas entre los datos: "sl rojo", "aadk-383", "movil 33 bg". */
export function finds(query: string, ...data: (string | null | undefined)[]): boolean {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const all = data.flatMap((s) => (s ? [plain(s)] : [])), packed = all.map(tight);
  return words.every((w) => { const t = tight(w); return all.some((s) => s.includes(w)) || (!!t && packed.some((s) => s.includes(t))); });
}
/** Lo que empieza con lo escrito va antes que lo que solo lo contiene. */
export const closeness = (query: string, name: string) => { const q = plain(query.trim()), n = plain(name); return n.startsWith(q) ? 0 : n.includes(` ${q}`) ? 1 : n.includes(q) ? 2 : 3; };
