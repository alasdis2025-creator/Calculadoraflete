/** Usuarios guardados en este equipo, para elegirlos al ingresar. Nunca la contraseña ni la sesión: solo a quién mostrar. */
export interface Profile { username: string; name: string; tone: number }
export const TONES = 5, MAX_PROFILES = 5;
const KEY = 'alas-fleet-perfiles', NO = 'alas-fleet-perfiles-no';
interface Disk { get: (k: string) => string | null; set: (k: string, v: string) => void }
const disk: Disk = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } } };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** De quien prefirió no guardarse queda esta huella, no su usuario. */
const trace = (u: string) => { let h = 2166136261; for (const c of u.trim().toLowerCase()) h = Math.imul(h ^ c.codePointAt(0)!, 16777619); return h >>> 0; };
const list = (d: Disk, key: string): unknown[] => { try { const v: unknown = JSON.parse(d.get(key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

export function readProfiles(d: Disk = disk): Profile[] {
  return list(d, KEY).flatMap((x) => { const p = x as Partial<Profile> | null; return typeof p?.username === 'string' && typeof p.name === 'string' ? [{ username: p.username, name: p.name, tone: Number.isInteger(p.tone) ? Math.abs(p.tone!) % TONES : 0 }] : []; }).slice(0, MAX_PROFILES);
}
export const findProfile = (username: string, d: Disk = disk) => readProfiles(d).find((p) => same(p.username, username));
/** El último en entrar va primero; si no hay lugar, sale el que hace más que no entra. */
export function saveProfile(p: Profile, d: Disk = disk): Profile[] {
  const next = [{ username: p.username, name: p.name, tone: p.tone }, ...readProfiles(d).filter((x) => !same(x.username, p.username))].slice(0, MAX_PROFILES);
  d.set(KEY, JSON.stringify(next)); return next;
}
export function removeProfile(username: string, d: Disk = disk): Profile[] { const next = readProfiles(d).filter((x) => !same(x.username, username)); d.set(KEY, JSON.stringify(next)); return next; }
export const askToSave = (username: string, d: Disk = disk) => !findProfile(username, d) && !list(d, NO).includes(trace(username));
export function dontAsk(username: string, d: Disk = disk) { d.set(NO, JSON.stringify([...new Set([...list(d, NO), trace(username)])].slice(-30))); }
/** El primer color que nadie usa todavía. */
export const freeTone = (d: Disk = disk) => { const used = readProfiles(d).map((p) => p.tone); for (let i = 0; i < TONES; i++) if (!used.includes(i)) return i; return used.length % TONES; };
