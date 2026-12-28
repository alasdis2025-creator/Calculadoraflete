// Arma la base de lugares de Paraguay para el buscador del mapa. Datos © OpenStreetMap (ODbL), volcado de Photon.
//   node src/geo-build.ts [volcado.jsonl.zst]      deja el resultado en .data/geo/paraguay.json
import { createReadStream } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';
import { GEO_FILE, fold, kindOf, metersApart } from './geo.ts';
import type { GeoRow } from './geo.ts';

const source = process.argv[2] ?? '.data/geo/photon-dump-paraguay-1.0-latest.jsonl.zst';
const rows: GeoRow[] = [], seen = new Map<string, GeoRow[]>();
const short = (s: string | undefined) => s?.replace(/^Departamento (de la|de los|del|de) /, '').replace(/^Departamento /, '').replace(/^Distrito Capital.*/, 'Capital');

function add(e: any): void {
  if (e.country_code !== 'py' || !Array.isArray(e.centroid)) return;
  const a = e.address ?? {}, kind = kindOf(e.osm_key, e.osm_value, !!e.housenumber);
  if (!kind) return;
  const name: string | undefined = kind === 'DIRECCION' ? a.street && `${a.street} ${e.housenumber}` : e.name?.['name:es'] ?? e.name?.name;
  if (!name) return;
  const detail = [...new Set([kind === 'CIUDAD' ? null : a.city ?? a.locality, short(a.state)])].filter((x) => x && x !== name).join(', ');
  const row: GeoRow = [name, kind, detail, +e.centroid[1].toFixed(5), +e.centroid[0].toFixed(5), +(e.importance ?? 0).toFixed(3)];
  // Una calle viene en muchos tramos, y una ciudad como punto y como contorno: queda una sola.
  const near = kind === 'CALLE' ? Infinity : kind === 'CIUDAD' || kind === 'PUEBLO' ? 10_000 : 60;
  const key = `${kind === 'PUEBLO' ? 'CIUDAD' : kind}|${fold(name)}|${kind === 'CALLE' ? detail : ''}`, same = seen.get(key) ?? [];
  const twin = same.find((o) => metersApart(o[3], o[4], row[3], row[4]) <= near);
  if (twin) {
    // Entre repetidos queda el más importante: Coronel Oviedo figura como ciudad y también como paraje.
    if (kind === 'CIUDAD' && twin[1] === 'PUEBLO' || kind === twin[1] && row[5] > twin[5]) twin.splice(0, twin.length, ...row);
    return;
  }
  same.push(row); seen.set(key, same); rows.push(row);
}
// Se corta solo en \n: `readline` también corta en separadores que aparecen dentro de los nombres.
const text = new TextDecoder(); let rest = '';
const line = (l: string) => { if (!l) return; const j = JSON.parse(l); if (j.type === 'Place') for (const e of j.content) add(e); };
for await (const chunk of createReadStream(source).pipe(createZstdDecompress())) {
  const parts = (rest + text.decode(chunk, { stream: true })).split('\n');
  rest = parts.pop()!; parts.forEach(line);
}
line(rest);
if (rows.length < 1000) throw new Error(`Solo ${rows.length} lugares: el volcado parece incompleto.`);
await writeFile(`${GEO_FILE}.tmp`, JSON.stringify(rows)); await rename(`${GEO_FILE}.tmp`, GEO_FILE);
const count: Record<string, number> = {}; for (const r of rows) count[r[1]] = (count[r[1]] ?? 0) + 1;
console.log(`${rows.length} lugares en ${GEO_FILE}`, count);
