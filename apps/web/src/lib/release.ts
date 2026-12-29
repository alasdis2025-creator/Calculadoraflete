// La app Android: su última versión, el enlace para instalarla y cómo publicar otra.
import { ApiError, NO_NETWORK, SERVER, toApiError } from './api.ts';
import { dec, int } from './format.ts';

export interface LatestApp { versionCode: number; versionName: string; sizeBytes: number; sha256: string; notes: string | null; createdAt: string }
export interface AppRelease extends LatestApp { id: string; active: boolean; createdByName: string }

/** Siempre baja la última: el enlace no cambia con cada versión. */
export const DOWNLOAD = `${SERVER}/v1/app/android/download`;
export const INSTALL_PATH = '/app';
export const installUrl = (origin: string) => `${origin}${INSTALL_PATH}`;
/** Desde otro teléfono, "localhost" es ese mismo teléfono. */
export const onlyHere = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host.startsWith('127.');
export const shareText = (url: string) => `ALAS Fleet para Android\n${url}`;
export const whatsapp = (url: string) => `https://wa.me/?text=${encodeURIComponent(shareText(url))}`;
export const megabytes = (bytes: number) => { const mb = bytes / 1_048_576; return `${mb < 10 ? dec(mb) : int(Math.round(mb))} MB`; };

export const APK_TYPE = 'application/vnd.android.package-archive', MAX_MB = 250;
export function checkApk(f: { name: string; size: number }): string | null {
  if (!/\.apk$/i.test(f.name)) return 'Elegí un archivo .apk.';
  return f.size > MAX_MB * 1_048_576 ? `Hasta ${MAX_MB} MB.` : null;
}
/** Con XMLHttpRequest: fetch no dice cuánto va subido. */
export function publish(file: File, notes: string, token: string, onProgress: (ratio: number) => void): Promise<AppRelease> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${SERVER}/v1/app/releases${notes.trim() ? `?notes=${encodeURIComponent(notes.trim())}` : ''}`);
    x.setRequestHeader('authorization', `Bearer ${token}`); x.setRequestHeader('content-type', APK_TYPE);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onerror = () => reject(new ApiError(0, 'SIN_RED', NO_NETWORK));
    x.onload = () => {
      if (x.status === 200) { try { resolve(JSON.parse(x.responseText) as AppRelease); } catch { reject(new ApiError(200, 'RESPUESTA_INVALIDA', 'Respuesta no válida del servidor.')); } }
      else void toApiError(new Response(x.responseText, { status: x.status < 200 ? 500 : x.status })).then(reject);
    };
    x.send(file);
  });
}

/** Archivo principal del panel dentro de su página: cambia con cada versión publicada. En desarrollo no hay. */
export const mainScript = (html: string) => /<script[^>]+src="([^"]*\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? null;
