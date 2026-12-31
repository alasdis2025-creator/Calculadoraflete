import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';

/** La tarea corre con la pantalla bloqueada: con el valor por defecto iOS no dejaría leer la clave en ese momento. */
const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const KEY = 'alas.db.key', NAME = 'alas.db.name', SESSION = 'alas.session';

export interface User { id: string; username: string; fullName: string; role: string; driverId: string | null; privacyAcceptedAt: string | null }
/** `token` null: la sesión venció; el usuario sigue identificado y el viaje en curso continúa. */
export interface Session { /** Entró sin servidor: puede trabajar, y se confirma solo cuando vuelva. */ offline?: true; token: string | null; expiresAt: string; user: User }

/** Para la puerta sin servidor. */
export const vault = { get: (k: string) => SecureStore.getItemAsync(k, OPTS), set: (k: string, v: string) => SecureStore.setItemAsync(k, v, OPTS), del: (k: string) => SecureStore.deleteItemAsync(k, OPTS) };
export const newSalt = (): string => Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');

export async function dbCredentials(): Promise<{ key: string; name: string }> {
  let key = await SecureStore.getItemAsync(KEY, OPTS);
  if (!key) {
    key = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
    // Primero se guarda la clave y después se crea la base: al revés, un corte dejaría datos sin clave.
    await SecureStore.setItemAsync(KEY, key, OPTS);
  }
  return { key, name: (await SecureStore.getItemAsync(NAME, OPTS)) ?? 'alas.db' };
}
/** Empieza con otro archivo. El anterior queda en el teléfono, sin tocar. */
export async function switchToNewDatabase(): Promise<void> { await SecureStore.setItemAsync(NAME, `alas-${Date.now()}.db`, OPTS); }

export async function readSession(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(SESSION, OPTS);
  return raw ? JSON.parse(raw) as Session : null;
}
export async function writeSession(s: Session | null): Promise<void> {
  if (s) await SecureStore.setItemAsync(SESSION, JSON.stringify(s), OPTS);
  else await SecureStore.deleteItemAsync(SESSION, OPTS);
}
