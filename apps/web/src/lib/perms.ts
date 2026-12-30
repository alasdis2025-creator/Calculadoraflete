import type { Role, TripStatus } from '@alas/core/types';
import { canTransition } from '@alas/core/settlement';

const AOP = ['ADMIN', 'OPERADOR', 'PROVEEDOR'], A = ['ADMIN'], AO = ['ADMIN', 'OPERADOR'], AF = ['ADMIN', 'FINANZAS'], AOF = ['ADMIN', 'OPERADOR', 'FINANZAS'];
/** Copia de la columna "Roles" de docs/CONTRATOS.md. Sirve para no ofrecer lo que la API va a rechazar; quien decide es la API. */
const RULES = {
  'live.view': AOP, 'dashboard.view': AOF,
  /** Iniciar y finalizar desde el mapa. */ 'trips.start': AOP, /** Este equipo va siempre en el camión: manda la ubicación. La oficina lo elige al iniciar. */ 'trips.drive': ['PROVEEDOR'],
  /** Viajes terminados y su PDF, que se baja solo desde Reportes; el proveedor, solo los suyos. */ 'reports.view': ['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR'],
  'trips.view': AOF, 'trips.create': AO, 'trips.track': AO, 'trips.adjust': A, 'trips.approve': A, 'trips.void': AO, /** Los hechos para probar. */ 'trips.delete': A, 'trips.close': AO, 'trips.notes': AO, 'trips.extras': AF,
  'settlements.view': AF, 'settlements.create': AF, 'settlements.approve': A, 'settlements.pay': AF, 'settlements.void': A,
  'alerts.view': AO, /** Conversación entre la oficina y el proveedor. */ 'chat.use': AOP, 'audit.view': A, /** Importes en el mapa. */ 'prices.view': A,
  /** Ajustes: los maestros para la oficina, lo propio para el proveedor. */ 'settings.view': ['ADMIN', 'OPERADOR', 'FINANZAS', 'PROVEEDOR'], /** Actualizar sus camiones, conductores y contacto. */ 'own.edit': ['PROVEEDOR'],
  'catalog.view': AOF, 'catalog.edit': A, 'users.view': A, /** Mirar el sistema como otra cuenta. */ 'preview.open': A, /** Subir, enviar y retirar la app Android. */ 'app.publish': A, /** Ver cómo está el servidor y reiniciarlo. */ 'server.manage': A, /** Cargar la demostración y borrar los datos. */ 'data.reset': A, 'devices.view': A, 'params.view': AO, 'params.edit': A,
} as const satisfies Record<string, readonly string[]>;
export type Action = keyof typeof RULES;

export const can = (role: Role | null | undefined, action: Action): boolean => !!role && (RULES[action] as readonly string[]).includes(role);
export const homeFor = (role: Role): string => (can(role, 'live.view') ? '/' : can(role, 'reports.view') ? '/reportes' : '/sin-acceso');

interface TripLike { status: TripStatus; recognizedM: number | null }
/** Qué admite el viaje según su estado, además del rol. */
export const tripAllows = {
  adjust: (t: TripLike) => t.status === 'FINALIZADO' || t.status === 'EN_REVISION',
  /** A precio fijo no hace falta reconocer los km. */
  approve: (t: TripLike, fixed = false) => canTransition(t.status, 'APROBADO') && t.status !== 'LIQUIDADO' && (fixed || t.recognizedM !== null),
  close: (t: TripLike) => t.status === 'EN_CURSO',
  void: (t: TripLike) => canTransition(t.status, 'ANULADO'),
  /** Uno en curso primero se cierra o se anula; uno aprobado o pagado no se borra. */
  remove: (t: TripLike) => ['PROGRAMADO', 'FINALIZADO', 'EN_REVISION', 'ANULADO'].includes(t.status),
  extras: (t: TripLike) => !['PROGRAMADO', 'LIQUIDADO', 'ANULADO'].includes(t.status),
};

/** Quien crea un pago no lo aprueba. */
export const canApproveSettlement = (me: { id: string; role: Role }, s: { status: string; createdBy: string }) => can(me.role, 'settlements.approve') && s.status === 'BORRADOR' && s.createdBy !== me.id;
