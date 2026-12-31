// Mapas sin conexión: en el teléfono simulado ya están.
type Zone = { id: string };
const done = { packId: 'a', percentage: 100, bytes: 21e6, complete: true, stale: false };
let saved: Record<string, typeof done> = { asuncion: done };
export const identifyMapRequests = () => {}, offlineStyle = () => null, downloadedZones = async () => saved, deleteZone = async () => { saved = {}; };
export async function downloadZone(_: unknown, z: Zone, onProgress: (s: typeof done) => void) {
  for (let p = 0; p < 100; p += 5) { onProgress({ ...done, percentage: p, bytes: p * 2.1e5, complete: false }); await new Promise((r) => setTimeout(r, 100)); }
  saved = { ...saved, [z.id]: done };
}
