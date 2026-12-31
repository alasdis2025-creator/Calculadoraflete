import { AppState } from 'react-native';
import { ON_ROAD, SOUNDS } from '@alas/core/sounds';
import type { Sound } from '@alas/core/sounds';
import { native } from './native.ts';

/** Sonidos cortos: los arma el teléfono, sin archivos. En silencio o vibración, Android los calla. */
interface Kept { get<T>(k: string): T | null; set(k: string, v: unknown): void }
const KEY = 'sonido'; let kept: Kept | null = null, on = true, driving = false; const last = new Map<Sound, number>();
export function setupSound(store: Kept): void { kept = store; on = store.get<boolean>(KEY) !== false; }
export const soundOn = () => on;
export function setSound(v: boolean): void { on = v; kept?.set(KEY, v); if (v) play('prender'); }
export const soundDriving = (v: boolean) => { driving = v; };
export function play(name: Sound, pitch = 1): void {
  if (!on || (driving && !ON_ROAD.includes(name)) || (AppState.currentState !== 'active' && name !== 'urgente')) return;
  const now = Date.now(); if (Math.abs(now - (last.get(name) ?? 0)) < (name === 'tocar' ? 90 : 900)) return; last.set(name, now);
  try { native?.sonar?.(SOUNDS[name].flatMap(([hz, at, len, vol]) => [hz * pitch, at, len, vol])); } catch (e) { console.warn('sonido', e); }
}
