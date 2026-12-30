import type { Driver, UserRow } from './types.ts';

/** Quién es de la oficina de ALAS y quién de una empresa de transporte. */
export type Team = 'ALAS' | 'PROVEEDORES';
export const TEAM: Record<Team, UserRow['role'][]> = { ALAS: ['ADMIN', 'OPERADOR', 'FINANZAS'], PROVEEDORES: ['PROVEEDOR', 'CONDUCTOR'] };
export type Member = UserRow & { /** Empresa: la suya, o la del conductor que usa la cuenta. */ company: string | null };
/** Para buscar sin fijarse en acentos ni mayúsculas. */
export const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Los usuarios de un grupo, los activos primero y por rol. `pick`: rol en ALAS, empresa en proveedores. */
export function membersOf(team: Team, users: UserRow[], drivers: Pick<Driver, 'userId' | 'providerId'>[], names: Map<string, string>, find = '', pick = ''): Member[] {
  const works = new Map(drivers.flatMap((d) => (d.userId ? [[d.userId, d.providerId] as const] : []))), word = plain(find.trim());
  return users.filter((u) => TEAM[team].includes(u.role)).map((u) => ({ u, at: u.providerId ?? works.get(u.id) ?? null }))
    .filter(({ u, at }) => !pick || (team === 'ALAS' ? u.role === pick : at === pick))
    .map(({ u, at }) => ({ ...u, company: at ? names.get(at) ?? null : null }))
    .filter((u) => !word || [u.fullName, u.username, u.company ?? ''].some((s) => plain(s).includes(word)))
    .sort((a, b) => Number(b.active) - Number(a.active) || TEAM[team].indexOf(a.role) - TEAM[team].indexOf(b.role));
}
