import { Linking, Platform } from 'react-native';
import app from '../../app.json';
import { newerApp } from '../domain/update.ts';
import type { LatestApp } from '../domain/update.ts';
import { http } from './api.ts';
import { API_URL } from './config.ts';

export const INSTALLED = { name: app.expo.version, code: app.expo.android.versionCode };
const EVERY_MS = 60 * 60_000, RETRY_MS = 10 * 60_000;
let latest: LatestApp | null = null, nextAt = 0;
export const availableUpdate = () => latest;
/** Pregunta al servidor como mucho una vez por hora. Si no contesta, reintenta a los 10 minutos. */
export async function checkUpdate(force = false): Promise<void> {
  if (Platform.OS !== 'android' || !API_URL || (!force && Date.now() < nextAt)) return;
  nextAt = Date.now() + RETRY_MS;
  const r = await http('GET', '/app/android');
  if (r.status !== 200) return;
  nextAt = Date.now() + EVERY_MS; latest = newerApp(r.body, INSTALLED.code);
}
/** La baja el navegador y Android pide confirmar la instalación. Lo guardado en el teléfono queda como está. */
export const openUpdate = () => Linking.openURL(`${API_URL}/v1/app/android/download`);
