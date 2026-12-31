// Arma las pantallas de la app Android para el navegador: ver LEEME.md.
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url)).replaceAll('\\', '/'), APP = resolve(HERE, '../../mobile').replaceAll('\\', '/'), WEB = resolve(HERE, '../src/main.tsx');
const NATIVE: Record<string, string> = { 'react-native': 'rn.tsx', '@maplibre/maplibre-react-native': 'mapa.tsx' }, OURS: Record<string, string> = { '/src/platform/runtime.ts': 'runtime.ts', '/src/platform/offlineMap.ts': 'zonas.ts' };

export const phoneApp: Plugin = {
  name: 'alas-telefono', enforce: 'pre',
  async resolveId(id, from) {
    const by = from?.replaceAll('\\', '/').split('?')[0];
    if (!by || !(by.startsWith(`${APP}/`) || by.startsWith(`${HERE}/`))) return;
    if (NATIVE[id]) return `${HERE}/${NATIVE[id]}`;
    if (/^expo(-|$)|safe-area-context$/.test(id)) return `${HERE}/expo.ts`;
    if (id.startsWith('.')) {
      const file = resolve(dirname(by), id).replaceAll('\\', '/'), sharp = file.replace(/\.png$/, '@3x.png');
      if (file.endsWith('.png')) return existsSync(sharp) ? sharp : file;
      const ours = OURS[file.slice(APP.length)];
      return ours && file.startsWith(APP) ? `${HERE}/${ours}` : undefined;
    }
    // La app no tiene sus paquetes instalados acá: usa los de la web.
    if (/^(react|react-dom|maplibre-gl|@alas\/core)(\/|$)/.test(id)) return this.resolve(id, WEB, { skipSelf: true });
    return;
  },
  transform(code, id) {
    if (!id.replaceAll('\\', '/').startsWith(`${APP}/src/`)) return;
    let n = 0, head = '';
    const out = code.replace(/\bprocess\.env\b/g, '({})').replace(/\b__DEV__\b/g, 'false').replace(/\brequire\((['"])(.*?)\1\)/g, (_, _q, path: string) => { head += `import __a${n} from ${JSON.stringify(path)};\n`; return `__a${n++}`; });
    return out === code ? undefined : { code: head + out, map: null };
  },
};
