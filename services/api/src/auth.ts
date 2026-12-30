import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Role } from '@alas/core/types';
import type { Q } from './db.ts';
import { loadSettings } from './context.ts';
import { ApiError } from './errors.ts';

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>;
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export interface Me { id: string; username: string; fullName: string; role: Role; driverId: string | null; /** Solo en la cuenta de un proveedor. */ providerId: string | null; privacyAcceptedAt: string | null; ip?: string; /** Quien mira, cuando es una vista previa: solo puede leer. */ previewBy?: string; }

export async function hashPassword(p: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(p.normalize('NFKC'), salt, 32, OPTS)).toString('base64')}`;
}
export async function verify(p: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$');
  const want = Buffer.from(hash!, 'base64');
  return timingSafeEqual(want, await scrypt(p.normalize('NFKC'), Buffer.from(salt!, 'base64'), 32, OPTS));
}
let dummy: Promise<string> | undefined;
export const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const ME = `select u.id, u.username, u.full_name, u.role, u.privacy_accepted_at, u.provider_id, d.id as driver_id from users u left join drivers d on d.user_id = u.id and d.active`;
/** Un proveedor dado de baja no entra, aunque su usuario siga activo. */
export const ALLOWED = `(u.active and (u.provider_id is null or exists (select 1 from providers p where p.id = u.provider_id and p.active)))`;
const toMe = (r: any): Me => ({ id: r.id, username: r.username, fullName: r.full_name, role: r.role, driverId: r.driver_id ?? null, providerId: r.provider_id ?? null, privacyAcceptedAt: r.privacy_accepted_at?.toISOString?.() ?? null });

/** De dónde viene el pedido. */
export interface From { ip?: string | undefined; agent?: string | undefined }
const agentOf = (f: From) => f.agent?.slice(0, 300) ?? null;

/** Intentos fallidos sobre usuarios que no existen: se bloquean igual que los reales, para no revelar cuáles existen. */
const ghosts = new Map<string, { n: number; until: number }>();

export async function login(q: Q, username: string, password: string, deviceId: string | null, now: Date, from: From = {}) {
  const fail = new ApiError(401, 'CREDENCIALES', 'Usuario o contraseña incorrectos.');
  const locked = new ApiError(429, 'BLOQUEADO', 'Demasiados intentos. Probá de nuevo en 15 minutos.'), name = username.trim().toLowerCase();
  const failed = (userId: string | null, lock = false) => q.query('insert into login_failures(at, user_id, locked, ip, user_agent) values ($1,$2,$3,$4,$5)', [now, userId, lock, from.ip ?? null, agentOf(from)]);
  const [u] = await q.query(`select u.*, ${ALLOWED} as allowed from users u where u.username = $1`, [name]);
  // Mismo trabajo exista o no el usuario: la demora no revela cuáles existen.
  if (!u || !u.allowed) {
    const g = ghosts.get(name) ?? { n: 0, until: 0 };
    if (g.until > +now) { await failed(u?.id ?? null, true); throw locked; }
    await verify(password, await (dummy ??= hashPassword('x')));
    if (ghosts.size > 5000) ghosts.clear();
    ghosts.set(name, g.n >= 4 ? { n: 0, until: +now + 15 * 60_000 } : { n: g.n + 1, until: 0 });
    await failed(u?.id ?? null);
    throw fail;
  }
  if (u.locked_until && u.locked_until > now) { await failed(u.id, true); throw locked; }
  if (!(await verify(password, u.password_hash))) {
    await q.query(`update users set failed_logins = case when failed_logins >= 4 then 0 else failed_logins + 1 end,
      locked_until = case when failed_logins >= 4 then $2::timestamptz else locked_until end where id = $1`, [u.id, new Date(+now + 15 * 60_000)]);
    await failed(u.id, u.failed_logins >= 4);
    throw fail;
  }
  await q.query('update users set failed_logins = 0, locked_until = null where id = $1', [u.id]);
  const token = randomBytes(32).toString('base64url');
  // Quien va en el camión puede pasar días sin cobertura; la oficina no.
  const expiresAt = new Date(+now + (['CONDUCTOR', 'PROVEEDOR'].includes(u.role) ? 30 * 24 : 12) * 3600_000);
  await q.query('insert into sessions(token_hash, user_id, device_id, created_at, expires_at, ip, user_agent, last_seen_at) values ($1,$2,$3,$4,$5,$6,$7,$4)', [sha(token), u.id, deviceId, now, expiresAt, from.ip ?? null, agentOf(from)]);
  const [me] = await q.query(`${ME} where u.id = $1`, [u.id]);
  return { token, expiresAt: expiresAt.toISOString(), user: { ...toMe(me), odometer: (await loadSettings(q)).validation.useOdometer } };
}
/** Un administrador abre el sistema como lo ve otra cuenta, o la suya. Sin clave, de solo lectura y por media hora. */
export async function preview(q: Q, by: Me, userId: string, now: Date, from: From = {}) {
  const [u] = await q.query(`select u.id, u.role from users u where u.id = $1 and ${ALLOWED}`, [userId]);
  if (!u) throw new ApiError(404, 'NO_ENCONTRADO', 'La cuenta no existe o está dada de baja.');
  if (u.role === 'CONDUCTOR') throw new ApiError(409, 'SIN_VISTA', 'El conductor usa la app del teléfono.');
  if (u.role === 'ADMIN' && u.id !== by.id) throw new ApiError(403, 'SIN_PERMISO', 'No se puede ver como otro administrador.');
  const token = randomBytes(32).toString('base64url'), expiresAt = new Date(+now + 30 * 60_000);
  await q.query('insert into sessions(token_hash, user_id, created_at, expires_at, ip, user_agent, preview_by) values ($1,$2,$3,$4,$5,$6,$7)', [sha(token), u.id, now, expiresAt, from.ip ?? null, agentOf(from), by.id]);
  const [me] = await q.query(`${ME} where u.id = $1`, [u.id]);
  return { token, expiresAt: expiresAt.toISOString(), user: { ...toMe(me), odometer: (await loadSettings(q)).validation.useOdometer } };
}
const SEEN_MS = 30_000;
/** La vista previa se corta si quien mira deja de ser administrador. */
const PREVIEW_OK = `(s.preview_by is null or exists (select 1 from users a where a.id = s.preview_by and a.active and a.role = 'ADMIN'))`;
export async function authenticate(q: Q, header: string | undefined, now: Date): Promise<Me> {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const [r] = token ? await q.query(`${ME.replace(' from users u', ', s.last_seen_at, s.preview_by from users u')} join sessions s on s.user_id = u.id where s.token_hash = $1 and s.revoked_at is null and s.expires_at > $2 and ${ALLOWED} and ${PREVIEW_OK}`, [sha(token), now]) : [];
  if (!r) throw new ApiError(401, 'SESION', 'Tu sesión venció. Iniciá sesión de nuevo.');
  // Mirar como otra persona no la muestra conectada.
  if (r.preview_by) return { ...toMe(r), previewBy: r.preview_by };
  // Una escritura cada tanto alcanza para saber quién está.
  if (!r.last_seen_at || +now - +r.last_seen_at > SEEN_MS) await q.query('update sessions set last_seen_at = $2 where token_hash = $1', [sha(token!), now]);
  return toMe(r);
}
/** Al salir se cierran también las vistas previas que abrió. */
export const logout = (q: Q, header: string, now: Date) => q.query('update sessions set revoked_at = $2 where revoked_at is null and (token_hash = $1 or preview_by = (select user_id from sessions where token_hash = $1 and preview_by is null))', [sha(header.slice(7)), now]);
export const revokeAll = (q: Q, userId: string, now: Date) => q.query('update sessions set revoked_at = $2 where (user_id = $1 or preview_by = $1) and revoked_at is null', [userId, now]);
