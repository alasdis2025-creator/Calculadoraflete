import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cx, Empty, ErrorState, Loading } from './kit.tsx';
import { useAppear, useLeave } from './motion.tsx';

export interface Column<T> { key: string; head: ReactNode; cell: (row: T) => ReactNode; /** Ancho de la columna en CSS grid. */ w: string; right?: boolean }
interface Props<T> {
  label: string; rows: T[] | undefined; columns: Column<T>[]; rowKey: (r: T) => string; error?: unknown; retry?: () => unknown;
  empty: ReactNode; onRow?: ((r: T) => void) | undefined; hasMore?: boolean; loadMore?: () => unknown; loadingMore?: boolean; rowHeight?: number; className?: string; foot?: ReactNode; /** Alto mínimo en píxeles. */ minHeight?: number; dim?: (r: T) => boolean; /** Con pocas filas la tarjeta termina donde terminan ellas. */ fit?: boolean; /** Fila elegida. */ on?: (r: T) => boolean;
}
/** Tabla virtualizada: solo existen en la página las filas visibles, haya diez viajes o diez mil. */
export function DataTable<T>({ label, rows, columns, rowKey, error, retry, empty, onRow, hasMore = false, loadMore, loadingMore = false, rowHeight = 52, className, foot, minHeight = 0, dim, on, fit = false }: Props<T>) {
  const scroller = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null);
  useLeave(frame);
  // Las filas entran en cascada al llegar los datos; al desplazarse, no.
  useAppear(scroller, { select: '[role=rowgroup] > [role=row]', inside: true, from: { y: 10 }, each: 0.028, during: 600, key: rows !== undefined });
  const count = rows?.length ?? 0;
  const v = useVirtualizer({ count, getScrollElement: () => scroller.current, estimateSize: () => rowHeight, overscan: 10, getItemKey: (i) => (rows?.[i] ? rowKey(rows[i]) : i) });
  const items = v.getVirtualItems(), last = items.at(-1)?.index ?? -1;
  useEffect(() => { if (hasMore && !loadingMore && !error && count && last >= count - 15) loadMore?.(); }, [hasMore, loadingMore, last, count, loadMore, error]);
  // Lo que ocupan los anchos mínimos, las separaciones (16) y los márgenes (24 y 24): recién por debajo de eso se desplaza de costado.
  const minWidth = columns.reduce((a, c) => a + Number(/\d+/.exec(c.w)?.[0] ?? 0), 0) + (columns.length - 1) * 16 + 48;
  const grid = { gridTemplateColumns: columns.map((c) => c.w).join(' '), minWidth };
  const click = (r: T) => (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('a,button,input,select,label') && !getSelection()?.toString()) onRow?.(r); };
  return (
    <div ref={frame} className={cx('card flex flex-col overflow-hidden', fit && count > 0 ? 'flex-initial' : 'flex-1', className)} style={{ minHeight }}>
      {rows === undefined ? (error ? <ErrorState error={error} retry={retry} /> : <Loading rows={9} />) : (
        <div ref={scroller} tabIndex={0} role="table" aria-label={label} aria-rowcount={hasMore ? -1 : count + 1} className={cx('min-h-0 overflow-auto', fit && count > 0 ? 'flex-initial' : 'flex-1')}>
          <div role="row" aria-rowindex={1} className="label sticky top-0 z-[1] grid items-center gap-4 border-b border-ink-100 bg-ink-50 px-6 py-2.5 !font-semibold" style={grid}>{columns.map((c) => <span key={c.key} role="columnheader" className={cx('truncate', c.right && 'text-right')}>{c.head}</span>)}</div>
          {count === 0 ? empty : (
            <div role="rowgroup" className="relative" style={{ height: v.getTotalSize(), minWidth }}>
              {items.map((it) => { const r = rows[it.index]!; return (
                <div key={it.key} role="row" aria-rowindex={it.index + 2} onClick={onRow && click(r)} style={{ ...grid, height: it.size, transform: `translateY(${it.start}px)` }}
                  className={cx('group/row absolute left-0 top-0 grid w-full items-center gap-4 border-b border-ink-100 px-6 text-body transition-colors before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:origin-center before:scale-y-0 before:rounded-r-full before:bg-brand-500 before:transition-transform before:duration-200', onRow && 'cursor-pointer hover:bg-tint hover:before:scale-y-100', dim?.(r) && 'text-ink-500', on?.(r) && 'bg-brand-50/60 before:scale-y-100')}>
                  {columns.map((c) => <div key={c.key} role="cell" className={cx('min-w-0 truncate', c.right && 'text-right tabular-nums')}>{c.cell(r)}</div>)}
                </div>); })}
            </div>
          )}
          {loadingMore && <p role="status" className="sticky left-0 py-3 text-center text-meta text-ink-500">Cargando más…</p>}
        </div>
      )}
      {!!error && rows !== undefined && <div className="p-2"><ErrorState compact error={error} retry={retry} /></div>}
      {foot && rows !== undefined && count > 0 && <footer className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-ink-100 px-6 py-3.5 text-body">{foot}</footer>}
    </div>
  );
}
