import { describe, expect, it } from 'vitest';
import type { UserRow } from '../src/lib/types.ts';
import { membersOf } from '../src/lib/users.ts';

const u = (id: string, role: UserRow['role'], over: Partial<UserRow> = {}): UserRow => ({ id, username: id, fullName: id, role, providerId: null, active: true, ...over });
const users = [u('baja', 'ADMIN', { active: false }), u('jefe', 'ADMIN'), u('sup', 'OPERADOR'), u('uno', 'PROVEEDOR', { providerId: 'p1' }), u('dos', 'PROVEEDOR', { providerId: 'p2' }), u('chofer', 'CONDUCTOR'), u('suelto', 'CONDUCTOR')];
const drivers = [{ userId: 'chofer', providerId: 'p1' }, { userId: null, providerId: 'p2' }], names = new Map([['p1', 'Fletes Ñandutí'], ['p2', 'Otra']]);
const ids = (team: 'ALAS' | 'PROVEEDORES', find = '', pick = '') => membersOf(team, users, drivers, names, find, pick).map((x) => x.id);

describe('usuarios de ALAS y de proveedores', () => {
  it('cada uno está en un solo panel, los activos primero', () => { expect(ids('ALAS')).toEqual(['jefe', 'sup', 'baja']); expect(ids('PROVEEDORES')).toEqual(['uno', 'dos', 'chofer', 'suelto']); });
  it('ALAS filtra por rol y proveedores por empresa, también sus conductores', () => { expect(ids('ALAS', '', 'OPERADOR')).toEqual(['sup']); expect(ids('PROVEEDORES', '', 'p1')).toEqual(['uno', 'chofer']); });
  it('busca por la empresa sin mirar tildes', () => { expect(ids('PROVEEDORES', 'nanduti')).toEqual(['uno', 'chofer']); expect(membersOf('PROVEEDORES', users, drivers, names).at(-1)!.company).toBeNull(); });
});
