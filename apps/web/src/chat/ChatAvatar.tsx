import { cx } from '../ui/kit.tsx';

/** Quién habla: el frente de un camión para el proveedor, la marca de ALAS para la oficina. `live`: tiene un viaje en curso. */
export function ChatAvatar({ office, live, small, onDark, className }: { office?: boolean; live?: boolean; small?: boolean; onDark?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cx('relative grid shrink-0 place-items-center', small ? 'h-7 w-7 rounded-[9px]' : 'h-11 w-11 rounded-[14px]', office ? 'bg-[#fff] shadow-e1' : 'bg-linear-to-br from-[#2C8DBE] to-[#0B4A6B] text-white', onDark && !office && 'ring-1 ring-white/35', className)}>
      {office ? <span className={cx('block bg-[url(/logo-alas.png)] bg-no-repeat', small ? 'h-[17px] w-[20px] bg-[length:66px_auto]' : 'h-[26px] w-[31px] bg-[length:102px_auto]')} /> : (
        <svg viewBox="0 0 24 24" width={small ? 17 : 26} height={small ? 17 : 26}>
          <rect x="3" y="1.6" width="18" height="15.4" rx="1.8" fill="currentColor" opacity=".42" />
          <path fill="currentColor" fillRule="evenodd" d="M7.4 6.2h9.200a1.600 1.600 0 0 1 1.550 1.200l1 3.900c.1.300.150.600.150.900v5.700a1.100 1.100 0 0 1-1.100 1.100H5.800a1.100 1.100 0 0 1-1.100-1.100v-5.700c0-.300.050-.600.150-.900l1-3.900A1.600 1.600 0 0 1 7.400 6.200Zm.5 1.600-.850 3.500h9.900l-.850-3.500Zm1.600 5.500v1.200h5v-1.200Zm0 2.300v1.200h5v-1.200ZM7 14a1.150 1.150 0 1 0 0 2.300A1.150 1.150 0 0 0 7 14Zm10 0a1.150 1.150 0 1 0 0 2.300A1.150 1.150 0 0 0 17 14Z" />
          <path fill="currentColor" d="M5.600 19.800h3.100v1.400a1 1 0 0 1-1 1H6.600a1 1 0 0 1-1-1Zm9.700 0h3.100v1.400a1 1 0 0 1-1 1h-1.100a1 1 0 0 1-1-1ZM2.200 9.100a.8.8 0 0 1 1.600 0v3a.8.8 0 0 1-1.600 0Zm18 0a.8.8 0 0 1 1.600 0v3a.8.8 0 0 1-1.600 0Z" />
        </svg>
      )}
      {live && <i className={cx('absolute -bottom-0.5 -right-0.5 rounded-full bg-[#22C55E] ring-2', small ? 'h-2 w-2' : 'h-3 w-3', onDark ? 'ring-brand-600' : 'ring-white')} />}
    </span>
  );
}
