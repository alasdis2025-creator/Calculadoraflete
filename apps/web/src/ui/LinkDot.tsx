import { useLink } from '../lib/link.ts';
import { cx } from './kit.tsx';

/** Azul: el servidor contesta. Rojo: no, y todo queda guardado en el equipo. */
export function LinkDot({ className }: { className?: string }) {
  const up = useLink(), text = up === false ? 'Sin servidor. Todo queda guardado' : 'Servidor en línea';
  if (up === null) return null;
  return <span role="img" aria-label={text} title={text} data-on={up} className={cx('enlace', className)}><i aria-hidden /><i aria-hidden /></span>;
}
