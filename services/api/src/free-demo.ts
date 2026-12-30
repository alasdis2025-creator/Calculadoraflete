import type { Q } from './db.ts';

/** El camión sale de verdad: su viaje de prueba se corta y le deja el lugar. */
export const freeDemo = (q: Q, truckId: string) => q.query(`update trips set status = 'ANULADO', void_reason = 'Salió en un viaje real' where truck_id = $1 and demo and status = 'EN_CURSO'`, [truckId]);
