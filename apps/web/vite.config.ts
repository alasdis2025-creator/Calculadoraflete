import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';
import { phoneApp } from './telefono/plugin.ts';

const api = { '/v1': { target: process.env.API_URL ?? 'http://127.0.0.1:4100', changeOrigin: true } };

// El panel publicado por https no puede hablar con una dirección sin https: mejor que falle al armarlo.
const server = process.env.VITE_API_URL?.trim();
if (server && !/^https:\/\/[^/\s]+\/?$/.test(server) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)) throw new Error('VITE_API_URL: tiene que ser https://direccion, sin nada después.');

/** Qué guarda el equipo para abrir sin servidor (sw.js). La app del conductor en Vista móvil no: solo la mira la oficina. */
const shellList: Plugin = { name: 'alas-guardar', apply: 'build', generateBundle(_, bundle) {
  const reach = (entry: string) => {
    const seen = new Set<string>(), go = (f: string) => { const x = bundle[f]; if (seen.has(f)) return; seen.add(f); if (x?.type !== 'chunk') return; for (const n of [...x.imports, ...x.dynamicImports, ...(x.viteMetadata?.importedCss ?? []), ...(x.viteMetadata?.importedAssets ?? [])]) go(n); };
    for (const x of Object.values(bundle)) if (x.type === 'chunk' && x.isEntry && x.name === entry) go(x.fileName);
    return seen;
  }, main = reach('index'), only = new Set([...reach('telefono')].filter((f) => !main.has(f)));
  this.emitFile({ type: 'asset', fileName: 'guardar.json', source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.map') && !only.has(f)).map((f) => `/${f}`).sort()) });
} };

export default defineConfig({
  plugins: [phoneApp, react(), tailwindcss(), shellList],
  server: { port: 4101, proxy: api },
  preview: { port: 4101, proxy: api },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, rollupOptions: { input: { index: 'index.html', telefono: 'telefono.html' } } },
  test: { environment: 'node', include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
});
