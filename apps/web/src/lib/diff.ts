import type { Currency } from '@alas/core/types';
import { date, dateTime, int, km, kmFromKm, meters, money, NO_DATA, price } from './format.ts';
import { CURRENCY, EXTRA_KIND, PLACE_KIND, readable, reviewText, ROLE, SETTLEMENT_STATUS, TRIP_STATUS, TRUCK_STATE, VEHICLE } from './labels.ts';

const LABEL: Record<string, string> = {
  recognizedM: 'Km reconocidos', correctedM: 'Km corregidos', reason: 'Motivo', reasons: 'Para revisar', reviewReasons: 'Para revisar', status: 'Estado', totalMinor: 'Total', amountMinor: 'Importe', currency: 'Moneda', legalName: 'Razón social', ruc: 'RUC',
  contact: 'Contacto', paymentTerms: 'Condiciones de pago', fullName: 'Nombre', username: 'Usuario', role: 'Rol', active: 'Activo', plate: 'Chapa', brand: 'Marca', model: 'Descripción', year: 'Año', capacityKg: 'Carga máxima (kg)', odometerRefKm: 'Odómetro de referencia',
  providerId: 'Proveedor', providerName: 'Proveedor', driverId: 'Conductor', driverName: 'Conductor', truckId: 'Camión', routeId: 'Ruta', routeName: 'Ruta', userId: 'Usuario de la app', tariffId: 'Tarifa', originPlaceId: 'Origen', destinationPlaceId: 'Destino',
  vehicleType: 'Tipo de vehículo', size: 'Modelo en el mapa', pricePerKm: 'Precio por km', fixedMinor: 'Precio por viaje', validFrom: 'Vigente desde', validTo: 'Vigente hasta', from: 'Desde', to: 'Hasta', paidOn: 'Fecha de pago', method: 'Forma de pago', reference: 'Comprobante', resolution: 'Resolución', phone: 'Teléfono', email: 'Correo',
  viajes: 'Viajes', repetidos: 'Repetidos', here: 'Con este equipo', notes: 'Notas', nota: 'Nota', formato: 'Formato', scheduledFor: 'Salida prevista', startedAt: 'Salida', finishedAt: 'Llegada', odometerStartKm: 'Odómetro inicial', odometerEndKm: 'Odómetro final', radiusM: 'Radio', name: 'Nombre', kind: 'Tipo', address: 'Dirección',
  lat: 'Latitud', lon: 'Longitud', trips: 'Viajes', skipped: 'Viajes excluidos', plannedM: 'Km previstos', plannedSource: 'Fuente km previstos', imei: 'IMEI', simIccid: 'Número del chip', versionName: 'Versión', versionCode: 'Número de versión',
};
export const fieldLabel = (k: string) => LABEL[k] ?? k.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const ACTION: Record<string, string> = {
  CREAR_LIQUIDACION: 'Creó el pago', APROBAR_LIQUIDACION: 'Aprobó el pago', ANULAR_LIQUIDACION: 'Anuló el pago', REGISTRAR_PAGO: 'Registró el pago', EXPORTAR: 'Descargó el pago', VOLVER_A_DESCARGAR: 'Volvió a descargar un reporte', INICIAR_VIAJE: 'Inició el viaje', FINALIZAR_VIAJE: 'Terminó el viaje',
  BORRAR_VIAJE: 'Borró un viaje', CAMBIAR_DESTINO: 'Cambió el destino', PROGRAMAR_VIAJE: 'Programó un viaje', AJUSTAR_KM: 'Cambió los km', APROBAR_VIAJE: 'Aprobó el viaje', ANULAR_VIAJE: 'Anuló el viaje', AGREGAR_ADICIONAL: 'Agregó un adicional', OBSERVACION: 'Anotó una observación', CREAR: 'Agregó', EDITAR: 'Editó', BORRAR: 'Borró', ASIGNAR: 'Asignó',
  CAMBIAR_PRECIO: 'Cambió el precio por km', CERRAR_TARIFA: 'Cerró la tarifa', ANULAR_TARIFA: 'Anuló la tarifa', CERRAR_VIAJE: 'Cerró el viaje', CAMBIAR_TELEFONO: 'Siguió el viaje desde otro teléfono', CIERRE_TARDIO_DEL_TELEFONO: 'El teléfono envió su cierre', CIERRE_TARDIO_NO_APLICADO: 'El teléfono envió su cierre tarde', EDITAR_Y_CAMBIAR_CLAVE: 'Editó y cambió la contraseña', CAMBIAR_AJUSTES: 'Cambió los parámetros', RESOLVER_ALERTA: 'Resolvió la alerta', ACEPTAR_PRIVACIDAD: 'Aceptó el aviso de privacidad', VER_COMO: 'Abrió la vista móvil de', PUBLICAR_APP: 'Publicó la app', RETIRAR_APP: 'Retiró la app', REPONER_APP: 'Repuso la app', CARGAR_DEMO: 'Cargó la demostración', BORRAR_DATOS: 'Borró los datos',
};
export const actionLabel = (a: string) => ACTION[a] ?? readable(a);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const CODES: Record<string, string> = { ...PLACE_KIND, ...VEHICLE, ...EXTRA_KIND, ...ROLE, ...CURRENCY, ...Object.fromEntries([TRIP_STATUS, SETTLEMENT_STATUS, TRUCK_STATE].flatMap((m) => Object.entries(m).map(([k, v]) => [k, v.label]))) };
const CODED = new Set(['status', 'kind', 'size', 'vehicleType', 'role', 'currency']);
/** Valor de un campo como lo lee una persona. `row` es la copia de la que sale: dice en qué moneda está un importe. */
export function showValue(v: unknown, key = '', row?: unknown): string {
  if (v === null || v === undefined || v === '') return NO_DATA;
  const currency = isObject(row) && (row['currency'] === 'PYG' || row['currency'] === 'USD') ? (row['currency'] as Currency) : null;
  if (/Minor$/.test(key) && /^-?\d+$/.test(String(v))) return currency ? money(String(v), currency) : `${int(Number(v))} (USD en centavos)`;
  if (key === 'pricePerKm' && currency) return price(String(v), currency);
  if (CODED.has(key) && typeof v === 'string') return CODES[v] ?? readable(v);
  if (/^(recognizedM|correctedM|plannedM)$/.test(key) && typeof v === 'number') return km(v);
  if (/^odometer.*Km$/.test(key)) return kmFromKm(v as number | string);
  if (key === 'radiusM' && typeof v === 'number') return meters(v);
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'number') return String(v).replace('.', ',');
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}T/.test(v) ? dateTime(v) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? date(v) : v;
  if (Array.isArray(v)) return v.length ? v.map((x) => (isObject(x) ? (typeof x['tripCode'] === 'string' ? `${x['tripCode']}: ${String(x['reason'] ?? '')}` : JSON.stringify(x)) : /easons$/.test(key) ? reviewText(String(x)) : String(x))).join(', ') : 'Ninguno';
  return JSON.stringify(v);
}

export interface FieldChange { key: string; from: unknown; to: unknown; /** El dato existía antes: es un cambio y no un alta. */ had: boolean }
/** Campos que cambiaron entre dos copias. Sin copia anterior, lista lo que se cargó. */
export function diffFields(before: unknown, after: unknown): FieldChange[] {
  const b = isObject(before) ? before : {}, a = isObject(after) ? after : {};
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].flatMap((key) => {
    const from = b[key], to = a[key];
    // Lo que falta en la copia nueva no se informó: no es que se haya borrado.
    if ((isObject(after) && !(key in a)) || JSON.stringify(from ?? null) === JSON.stringify(to ?? null)) return [];
    return [{ key, from, to, had: key in b }];
  });
}
const INTERNAL = new Set(['id', 'createdAt', 'assignedBy', 'truckCount', 'privacyAcceptedAt']);
const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
/** Lo que le dice algo a quien lee: sin datos internos, sin campos que se cargaron vacíos y sin el identificador de algo que ya figura con su nombre. */
export const readableChanges = (before: unknown, after: unknown) => {
  const all = diffFields(before, after), keys = new Set(all.filter((c) => !blank(c.to)).map((c) => c.key));
  return all.filter((c) => !INTERNAL.has(c.key) && (c.had || !blank(c.to)) && !(c.key === 'truckId' ? keys.has('plate') : c.key.endsWith('Id') && keys.has(`${c.key.slice(0, -2)}Name`)));
};
