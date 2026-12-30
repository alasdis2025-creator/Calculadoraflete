import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { simplify } from '@alas/core/gps';
import { Roads, unpackRoads } from './roads.ts';
import type { At } from './roads.ts';

const roads = new Roads(unpackRoads(readFileSync(workerData as string)));
parentPort!.on('message', ({ id, from, to, heading }: { id: number; from: At; to: At; heading: number | null }) => {
  const p = roads.route(from, to, heading);
  // Tres metros no se ven en el mapa y achican varias veces lo que viaja al teléfono.
  parentPort!.postMessage({ id, path: p && { distanceM: Math.round(p.distanceM), durationS: Math.round(p.durationS), line: simplify(p.line.map(([lon, lat]) => ({ lat, lon })), 3).map((x) => [+x.lon.toFixed(5), +x.lat.toFixed(5)]) } });
});
