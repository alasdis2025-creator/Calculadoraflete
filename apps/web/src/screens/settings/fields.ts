import type { FieldDef } from '../../lib/form.ts';
import { options, TRUCK_STATE, VEHICLE } from '../../lib/labels.ts';
import type { Option } from '../../ui/Select.tsx';

export const activeField: FieldDef = { key: 'active', label: 'Activo', type: 'bool', only: 'edit' };
export const PROVIDER_FIELDS: FieldDef[] = [
  { key: 'legalName', label: 'Razón social', type: 'text', required: true, wide: true }, { key: 'ruc', label: 'RUC', type: 'text', max: 20 }, { key: 'contact', label: 'Contacto', type: 'text' }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, { key: 'email', label: 'Correo', type: 'email' },
  { key: 'paymentTerms', label: 'Condiciones de pago', type: 'text', wide: true, max: 500 }, { key: 'notes', label: 'Notas', type: 'textarea' }, activeField,
];
export const driverFields = (providers: Option[], accounts: Option[]): FieldDef[] => [
  { key: 'fullName', label: 'Nombre completo', type: 'text', required: true, wide: true }, { key: 'providerId', label: 'Proveedor', type: 'select', required: true, options: providers }, { key: 'phone', label: 'Teléfono', type: 'tel', max: 40 },
  { key: 'userId', label: 'Usuario de la app', type: 'select', options: accounts, none: 'Sin usuario' }, activeField,
];
export const truckFields = (providers: Option[], odometer: boolean): FieldDef[] => [
  { key: 'plate', label: 'Chapa', type: 'text', required: true, max: 12 }, { key: 'model', label: 'Descripción', type: 'text', max: 60, tip: 'Cómo lo reconocés: BG MOVIL 33' }, { key: 'vehicleType', label: 'Tipo', type: 'select', required: true, options: options(VEHICLE) }, { key: 'size', label: 'Modelo en el mapa', type: 'size' },
  { key: 'providerId', label: 'Proveedor', type: 'select', required: true, only: 'create', options: providers }, { key: 'brand', label: 'Marca', type: 'text', max: 60 },
  { key: 'year', label: 'Año', type: 'integer', max: 4, check: (v) => (/^\d{4}$/.test(v) && Number(v) >= 1950 && Number(v) <= 2100 ? null : 'Ejemplo: 2019') }, { key: 'capacityKg', label: 'Carga máxima (kg)', type: 'number' }, ...(odometer ? [{ key: 'odometerRefKm', label: 'Odómetro (km)', type: 'number' } as const] : []),
  { key: 'status', label: 'Estado', type: 'select', required: true, initial: 'ACTIVO', options: options(TRUCK_STATE) },
];
