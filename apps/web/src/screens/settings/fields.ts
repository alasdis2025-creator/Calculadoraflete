import type { FieldDef } from '../../lib/form.ts';
import { nextNoPlate, noPlate } from '../../lib/fleet.ts';
import { options, TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import type { Option } from '../../ui/Select.tsx';

export const activeField: FieldDef = { key: 'active', label: 'Activo', type: 'bool', only: 'edit' };
export const PROVIDER_FIELDS: FieldDef[] = [
  { key: 'legalName', label: 'Razón social', type: 'text', required: true, wide: true }, { key: 'ruc', label: 'RUC', type: 'text', max: 20 }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, activeField,
  { key: 'contact', label: 'Contacto', type: 'text', more: true }, { key: 'email', label: 'Correo', type: 'email', more: true }, { key: 'paymentTerms', label: 'Condiciones de pago', type: 'text', wide: true, max: 500, more: true }, { key: 'notes', label: 'Notas', type: 'textarea', more: true },
];
const provider = (providers: Option[]): FieldDef => ({ key: 'providerId', label: 'Proveedor', type: 'select', required: true, options: providers });
export const driverFields = (providers: Option[], accounts: Option[]): FieldDef[] => [
  { key: 'fullName', label: 'Nombre completo', type: 'text', required: true, wide: true }, { ...provider(providers), only: 'create' }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, activeField,
  { ...provider(providers), only: 'edit', more: true, tip: 'Al cambiarlo, elige entre los camiones del nuevo' }, { key: 'userId', label: 'Usuario de la app', type: 'select', options: accounts, none: 'Sin usuario', more: true },
];
/** `trucks`: para guardar los que todavía no tienen chapa. */
export const truckFields = (providers: Option[], odometer: boolean, trucks: { plate: string }[]): FieldDef[] => [
  { key: 'model', label: 'Descripción', type: 'text', required: true, max: 60, tip: 'Cómo lo reconocés: BG MOVIL 33' }, { key: 'plate', label: 'Chapa', type: 'text', max: 12, tip: 'Si todavía no la tenés, dejala vacía', blank: noPlate, empty: nextNoPlate(trucks) },
  { ...provider(providers), only: 'create', wide: true }, { key: 'vehicleType', label: 'Tipo', type: 'select', required: true, options: options(VEHICLE) }, { key: 'status', label: 'Estado', type: 'select', required: true, only: 'edit', options: options(TRUCK_STATE) },
  { key: 'size', label: 'Modelo en el mapa', type: 'size', wide: true },
  { key: 'brand', label: 'Marca', type: 'text', max: 60, more: true }, { key: 'year', label: 'Año', type: 'integer', max: 4, more: true, check: (v) => (/^\d{4}$/.test(v) && Number(v) >= 1950 && Number(v) <= 2100 ? null : 'Ejemplo: 2019') }, { key: 'capacityKg', label: 'Carga máxima (kg)', type: 'number', more: true },
  ...(odometer ? [{ key: 'odometerRefKm', label: 'Odómetro (km)', type: 'number', more: true } as const] : []), { key: 'status', label: 'Estado', type: 'select', required: true, only: 'create', initial: 'ACTIVO', options: options(TRUCK_STATE), more: true },
];
