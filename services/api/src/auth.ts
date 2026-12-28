import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Role } from '@alas/core/types';
import type { Q } from './db.ts';
import { ApiError } from './errors.ts';

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>;
const OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export interface Me { id: string; username: string; fullName: string; role: Role; driverId: string | null; /** Solo en la cuenta de un proveedor. */ providerId: string | null; privacyAcceptedAt: string | null; ip?: string; }

export async function hashPassword(p: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(p.normalize('NFKC'), salt, 32, OPTS)).toString('base64')}`;
}
async function verify(p: string, stored: string): Promise<boolean> {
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

/** Intentos fallidos sobre usuarios que no existen: se bloquean igual que los reales, para no revelar cuáles existen. */
const ghosts = new Map<string, { n: number; until: number }>();

export async function login(q: Q, username: string, password: string, deviceId: string | null, now: Date) {
  const fail = new ApiError(401, 'CREDENCIALES', 'Usuario o contraseña incorrectos.');
  const locked = new ApiError(429, 'BLOQUEADO', 'Demasiados intentos. Probá de nuevo en 15 minutos.'), name = username.trim().toLowerCase();
  const [u] = await q.query(`select u.*, ${ALLOWED} as allowed from users u where u.username = $1`, [name]);
  // Mismo trabajo exista o no el usuario: la demora no revela cuáles existen.
  if (!u || !u.allowed) {
    const g = ghosts.get(name) ?? { n: 0, until: 0 };
    if (g.until > +now) throw locked;
    await verify(password, await (dummy ??= hashPassword('x')));
    if (ghosts.size > 5000) ghosts.clear();
    ghosts.set(name, g.n >= 4 ? { n: 0, until: +now + 15 * 60_000 } : { n: g.n + 1, until: 0 });
    throw fail;
  }
  if (u.locked_until && u.locked_until > now) throw locked;
  if (!(await verify(password, u.password_hash))) {
    await q.query(`update users set failed_logins = case when failed_logins >= 4 then 0 else failed_logins + 1 end,
      locked_until = case when failed_logins >= 4 then $2::timestamptz else locked_until end where id = $1`, [u.id, new Date(+now + 15 * 60_000)]);
    throw fail;
  }
  await q.query('update users set failed_logins = 0, locked_until = null where id = $1', [u.id]);
  const token = randomBytes(32).toString('base64url');
  // Quien va en el camión puede pasar días sin cobertura; la oficina no.
  const expiresAt = new Date(+now + (['CONDUCTOR', 'PROVEEDOR'].includes(u.role) ? 30 * 24 : 12) * 3600_000);
  await q.query('insert into sessions(token_hash, user_id, device_id, created_at, expires_at) values ($1,$2,$3,$4,$5)', [sha(token), u.id, deviceId, now, expiresAt]);
  const [me] = await q.query(`${ME} where u.id = $1`, [u.id]);
  return { token, expiresAt: expiresAt.toISOString(), user: toMe(me) };
}
export async function authenticate(q: Q, header: string | undefined, now: Date): Promise<Me> {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const [r] = token ? await q.query(`${ME} join sessions s on s.user_id = u.id where s.token_hash = $1 and s.revoked_at is null and s.expires_at > $2 and ${ALLOWED}`, [sha(token), now]) : [];
  if (!r) throw new ApiError(401, 'SESION', 'Tu sesión venció. Iniciá sesión de nuevo.');
  return toMe(r);
}
export const logout = (q: Q, header: string, now: Date) => q.query('update sessions set revoked_at = $2 where token_hash = $1', [sha(header.slice(7)), now]);
export const revokeAll = (q: Q, userId: string, now: Date) => q.query('update sessions set revoked_at = $2 where user_id = $1 and revoked_at is null', [userId, now]);
