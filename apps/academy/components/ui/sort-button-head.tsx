'use client';

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { TableHead } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { ariaSort, nextSort, type Sort, type SortDir } from '@/lib/list-controls';

/**
 * A column heading that sorts a list held in the browser (audit UX-07), such as search results the
 * page fetched after it opened. It works like `SortableHead`, but sorts the rows in place instead
 * of loading the page again, so what was searched for is kept.
 *
 * `sort` is null while the list is in the order it came in (a search's closest matches first).
 */
export function SortButtonHead<K extends string>({
  label,
  column,
  sort,
  onSort,
  firstDir = 'asc',
  numeric,
  className,
}: {
  label: string;
  column: K;
  sort: Sort<K> | null;
  onSort: (next: Sort<K>) => void;
  firstDir?: SortDir;
  numeric?: boolean;
  className?: string;
}) {
  const active = sort?.key === column;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  const next = sort ? nextSort(sort, column, firstDir) : { key: column, dir: firstDir };
  return (
    <TableHead numeric={numeric} className={className} aria-sort={sort ? ariaSort(sort, column) : 'none'}>
      <button
        type="button"
        onClick={() => onSort(next)}
        data-testid={`sort-${column}`}
        title={`Sort by ${label.toLowerCase()}${next.dir === 'desc' ? ', largest or latest first' : ''}`}
        className={cn('inline-flex items-center gap-1 hover:text-foreground', active && 'text-foreground')}
      >
        {label}
        <Icon aria-hidden className={cn('h-3.5 w-3.5 print:hidden', !active && 'opacity-40')} />
      </button>
    </TableHead>
  );
}
