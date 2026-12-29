import { Bell, FileText, Map as MapIcon, ScrollText, Settings, Smartphone, Truck, type LucideIcon } from 'lucide-react';
import type { Action } from '../lib/perms.ts';
import { previewing, READ_ONLY } from '../lib/preview.ts';
import { leavePush } from '../lib/push.ts';
import { logout } from '../lib/session.tsx';
import { toast } from '../ui/toast.tsx';

/** `short`: para el menú de abajo del teléfono. `wide`: en la barra de arriba, solo en la computadora. */
export interface Section { to: string; label: string; short?: string; need: Action; icon: LucideIcon; wide?: boolean }
export const MENU: Section[] = [
  { to: '/', label: 'Centro de control', short: 'Mapa', need: 'live.view', icon: MapIcon }, { to: '/viajes', label: 'Viajes', need: 'trips.view', icon: Truck },
  { to: '/reportes', label: 'Reportes', need: 'reports.view', icon: FileText }, { to: '/alertas', label: 'Alertas', need: 'alerts.view', icon: Bell },
  { to: '/auditoria', label: 'Auditoría', need: 'audit.view', icon: ScrollText },
  ...(previewing ? [] : [{ to: '/vista-movil', label: 'Vista móvil', need: 'preview.open', icon: Smartphone, wide: true } satisfies Section]), { to: '/ajustes', label: 'Ajustes', need: 'settings.view', icon: Settings },
];
export const signOut = () => { if (previewing) toast(READ_ONLY); else void leavePush().then(logout); };
