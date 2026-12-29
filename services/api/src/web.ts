// El panel servido por la misma API: una sola dirección para todo.
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

export const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', /* El mapa carga una parte así: con otro tipo, el navegador la rechaza. */ '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg']), /** El mapa base y, si hay clave, las fotos del satélite. */ TILES = 'https://tiles.openfreemap.org https://ibasemaps-api.arcgis.com', zip = promisify(gzip);
/** Solo lo propio y el mapa base. Sin subir a https por la fuerza: en la red local se entra por http. */
export const CSP = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${TILES}; font-src 'self' data:; connect-src 'self' data: blob: ${TILES}; worker-src 'self' blob:; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`;

export function webRoutes(app: FastifyInstance, dir: string) {
  const root = normalize(dir), cache = new Map<string, { mtime: number; body: Buffer; packed: Buffer | null }>();
  const load = async (path: string) => {
    const file = normalize(join(root, path));
    if (!file.startsWith(root + sep)) return null;
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) { cache.delete(file); return null; }
    const had = cache.get(file);
    if (had?.mtime === s.mtimeMs) return had;
    const body = await readFile(file), made = { mtime: s.mtimeMs, body, packed: TEXT.has(extname(file)) && body.length > 1024 ? await zip(body) : null };
    cache.set(file, made); return made;
  };
  app.get('/*', { config: { public: true } }, async (rq, rp) => {
    let path: string;
    try { path = decodeURIComponent(new URL(rq.url, 'http://x').pathname); } catch { return rp.callNotFound(); }
    if (path.includes('\0') || /^\/v1(\/|$)/.test(path)) return rp.callNotFound();
    let name = path === '/' ? '/index.html' : path, f = await load(name);
    // Las pantallas del panel no son archivos; un archivo que falta, sí es un error.
    if (!f && !extname(path)) f = await load((name = '/index.html'));
    if (!f) return rp.callNotFound();
    const fixed = name.startsWith('/assets/');
    void rp.header('content-type', TYPES[extname(name)] ?? 'application/octet-stream').header('cache-control', fixed ? 'public, max-age=31536000, immutable' : 'no-cache').header('content-security-policy', CSP).header('vary', 'accept-encoding');
    if (f.packed && /\bgzip\b/.test(String(rq.headers['accept-encoding'] ?? ''))) return rp.header('content-encoding', 'gzip').send(f.packed);
    return rp.send(f.body);
  });
}
