/** Se fijan al compilar (eas.json o .env local). Ninguna es secreta: van dentro del APK. */
export const API_URL: string | null = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') || null;
export const MAP_STYLE_LIGHT = process.env.EXPO_PUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty';
export const MAP_STYLE_DARK = process.env.EXPO_PUBLIC_MAP_STYLE_DARK_URL || 'https://tiles.openfreemap.org/styles/dark';
/** Con un servidor de mapas propio se usa su estilo tal cual. */
export const OWN_STYLE = Boolean(process.env.EXPO_PUBLIC_MAP_STYLE_URL);
export const RETENTION_DAYS = Number(process.env.EXPO_PUBLIC_RETENTION_DAYS) || 30;
export const REQUEST_TIMEOUT_MS = 25_000;
/** Con una respuesta lenta, 500 puntos tardan más que una consulta. Tiene que ser menor que el turno de sincronización (60 s). */
export const SYNC_TIMEOUT_MS = 45_000;
