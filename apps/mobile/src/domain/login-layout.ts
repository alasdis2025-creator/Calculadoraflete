/** Lo que ocupan logo, campos y botón, con aire. */
const FORM = 420, RATIO = 962 / 1036;
/** Tamaño del mapa del ingreso, o nada si no entra: con el teclado abierto o en un teléfono bajo mandan los campos. */
export function loginLayout(p: { width: number; height: number; top: number; bottom: number; typing: boolean }): { width: number; height: number } | null {
  const free = p.height - p.top - p.bottom - FORM - 50;
  if (p.typing || free < 130) return null;
  const width = Math.min(p.width * 0.84, free * RATIO, 420);
  return { width: Math.round(width), height: Math.round(width / RATIO) };
}
