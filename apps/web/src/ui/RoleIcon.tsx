import { Building2, Headset, IdCard, ShieldCheck, UserRound, Wallet, type LucideIcon } from 'lucide-react';
import { ChatAvatar } from '../chat/ChatAvatar.tsx';
import type { UserRow } from '../lib/types.ts';
import { cx } from './kit.tsx';

type Role = UserRow['role'];
const ICON: Record<Role, LucideIcon> = { ADMIN: ShieldCheck, OPERADOR: Headset, FINANZAS: Wallet, PROVEEDOR: Building2, CONDUCTOR: IdCard };
export const RoleGlyph = ({ role }: { role: Role }) => { const Icon = ICON[role]; return <Icon size={16} />; };
/** Una persona por lo que hace. Proveedores y conductores llevan el camión. */
export function RoleIcon({ role, live }: { role: Role | null | undefined; live?: boolean }) {
  if (role === 'PROVEEDOR' || role === 'CONDUCTOR') return <ChatAvatar small {...(live ? { live } : {})} />;
  const Icon = (role && ICON[role]) || UserRound;
  return <span aria-hidden className={cx('relative grid h-7 w-7 shrink-0 place-items-center rounded-[9px]', role ? 'bg-brand-50 text-brand-700' : 'bg-red-50 text-red-700')}><Icon size={15} />{live && <i className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#22C55E] ring-2 ring-white" />}</span>;
}
