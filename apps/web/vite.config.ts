import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

const api = { '/v1': { target: process.env.API_URL ?? 'http://127.0.0.1:4100', changeOrigin: true } };

// El panel publicado por https no puede hablar con una dirección sin https: mejor que falle al armarlo.
const server = process.env.VITE_API_URL?.trim();
if (server && !/^https:\/\/[^/\s]+\/?$/.test(server) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)) throw new Error('VITE_API_URL: tiene que ser https://direccion, sin nada después.');

/** Qué guarda el equipo para abrir sin servidor (sw.js). */
const shellList: Plugin = { name: 'alas-guardar', apply: 'build', generateBundle(_, bundle) { this.emitFile({ type: 'asset', fileName: 'guardar.json', source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.map')).map((f) => `/${f}`).sort()) }); } };

export default defineConfig({
  plugins: [react(), tailwindcss(), shellList],
  server: { port: 4101, proxy: api },
  preview: { port: 4101, proxy: api },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { environment: 'node', include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
});
