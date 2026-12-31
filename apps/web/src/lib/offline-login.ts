// Ingresar sin servidor. La contraseña no se guarda: abre una copia cifrada que quedó en este equipo la última vez que esa persona entró con conexión.
import type { Me } from './types.ts';

interface Box { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const PASS = 'alas-fleet-ingreso:', SEEN = 'alas-fleet-visto:', ROUNDS = 310_000, VALID_MS = 30 * 86_400_000;
const disk = (): Box | null => { try { return localStorage; } catch { return null; } };
const name = (u: string) => u.trim().toLowerCase();
const b64 = (b: ArrayBuffer | Uint8Array) => { let s = ''; for (const x of new Uint8Array(b as ArrayBuffer)) s += String.fromCharCode(x); return btoa(s); };
const raw = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyOf(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key: CryptoKey, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value))))}`;
}
async function unseal<T>(key: CryptoKey, text: string): Promise<T> {
  const [iv, data] = text.split('.');
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw(iv!) }, key, raw(data!)))) as T;
}

/** La llave de quien está adentro, solo en memoria: con ella se cifra lo último que ve. */
let open: { user: string; key: CryptoKey } | null = null;
export const closeVault = () => { open = null; };

/** Después de entrar con conexión. */
export async function enroll(username: string, password: string, user: Me, box = disk(), now = Date.now()): Promise<void> {
  if (!box || !globalThis.crypto?.subtle) return;
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16)), key = await keyOf(password, salt), k = PASS + name(username);
    // Con otra contraseña, lo que vio antes ya no se puede abrir.
    box.setItem(k, JSON.stringify({ salt: b64(salt), user: await seal(key, { user, at: now }) })); box.removeItem(SEEN + name(username));
    open = { user: name(username), key };
  } catch { /* sin lugar: esa persona entra solo con conexión */ }
}
export type Offline = { ok: true; user: Me; seen: string | null } | { ok: false; why: 'NUNCA' | 'CLAVE' };
export async function enterOffline(username: string, password: string, box = disk(), now = Date.now()): Promise<Offline> {
  const text = box?.getItem(PASS + name(username));
  if (!text || !globalThis.crypto?.subtle) return { ok: false, why: 'NUNCA' };
  let key: CryptoKey, had: { user: Me; at: number };
  try { const s = JSON.parse(text) as { salt: string; user: string }; key = await keyOf(password, raw(s.salt)); had = await unseal(key, s.user); } catch { return { ok: false, why: 'CLAVE' }; }
  if (now - had.at > VALID_MS || had.at - now > 86_400_000) return { ok: false, why: 'NUNCA' };
  open = { user: name(username), key };
  let seen: string | null = null;
  try { const v = box!.getItem(SEEN + name(username)); if (v) seen = await unseal<string>(key, v); } catch { /* sin lo último visto entra igual */ }
  return { ok: true, user: had.user, seen };
}
/** Copia cifrada de lo último visto, para el próximo ingreso sin servidor. */
export async function keepSeen(username: string, text: string, box = disk()): Promise<void> {
  if (!box || open?.user !== name(username)) return;
  try { box.setItem(SEEN + name(username), await seal(open.key, text)); } catch { /* sin lugar */ }
}
/** El servidor dijo que esa contraseña ya no vale, o que esa persona no entra más. */
export function revoke(username: string, box = disk()): void { try { box?.removeItem(PASS + name(username)); box?.removeItem(SEEN + name(username)); } catch { /* sin almacenamiento */ } }
export const isSeenKey = (k: string) => k.startsWith(SEEN);
