import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { TableHead } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { ariaSort, nextSort, sortParam, type PageWindow, type Sort, type SortDir } from '@/lib/list-controls';

/**
 * A column heading that sorts the list. Click once for the column's natural order, again for the
 * reverse. The order lives in the address (`?sort=name`, `?sort=-name`), so it survives a reload
 * and can be shared.
 *
 * `href` receives the order a click asks for and returns the address for it; build it with
 * `listHref` so the filters are kept and the list goes back to page one.
 */
export function SortLink<K extends string>({
  label,
  column,
  sort,
  href,
  firstDir = 'asc',
  className,
}: {
  label: string;
  column: K;
  sort: Sort<K>;
  href: (sort: string) => string;
  firstDir?: SortDir;
  className?: string;
}) {
  const active = sort.key === column;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  const next = nextSort(sort, column, firstDir);
  return (
    <Link
      href={href(sortParam(next))}
      scroll={false}
      data-testid={`sort-${column}`}
      title={`Sort by ${label.toLowerCase()}${next.dir === 'desc' ? ', largest or latest first' : ''}`}
      className={cn('inline-flex items-center gap-1 hover:text-foreground print:pointer-events-none', active && 'text-foreground', className)}
    >
      {label}
      <Icon aria-hidden className={cn('h-3.5 w-3.5 print:hidden', !active && 'opacity-40')} />
    </Link>
  );
}

/** `SortLink` inside the shared table heading cell, with the order announced to screen readers. */
export function SortableHead<K extends string>({
  numeric,
  className,
  ...link
}: Parameters<typeof SortLink<K>>[0] & { numeric?: boolean }) {
  return (
    <TableHead numeric={numeric} className={className} aria-sort={ariaSort(link.sort, link.column)}>
      <SortLink {...link} className={undefined} />
    </TableHead>
  );
}

/**
 * The line under a list: "Showing 51–100 of 640 students" with Previous and Next.
 * Nothing is drawn for an empty list; the buttons appear only when there is another page.
 */
export function Pager({ window: w, hrefFor, what = 'rows' }: { window: PageWindow; hrefFor: (page: number) => string; what?: string }) {
  if (w.total === 0) return null;
  const number = (n: number) => n.toLocaleString('en-PK');
  return (
    <nav className="flex flex-wrap items-center justify-between gap-2 text-sm print:hidden" aria-label="Pages" data-testid="pager">
      <span className="text-muted-foreground" data-testid="pager-range">
        Showing {number(w.first)}–{number(w.last)} of {number(w.total)} {what}
        {w.pages > 1 ? ` · page ${w.page} of ${w.pages}` : ''}
      </span>
      {w.pages > 1 && (
        <div className="flex gap-2">
          {w.page > 1 && (
            <Button asChild size="sm" variant="outline">
              <Link href={hrefFor(w.page - 1)} rel="prev">
                Previous
              </Link>
            </Button>
          )}
          {w.page < w.pages && (
            <Button asChild size="sm" variant="outline">
              <Link href={hrefFor(w.page + 1)} rel="next">
                Next
              </Link>
            </Button>
          )}
        </div>
      )}
    </nav>
  );
}

/**
 * The line under a short "latest few" panel that reads only its newest rows (`.limit(30)`), shown
 * once the panel is full, so nobody takes the panel for the whole history (audit UX-07). A list
 * that must be complete is paged with `readPage()` or read in full with `allRows()` instead.
 */
export function LatestOnly({
  shown,
  limit,
  what,
  label,
  className,
}: {
  shown: number;
  limit: number;
  what: string;
  /** The sentence in another language (the parent portal passes its Urdu); `what` is then unused. */
  label?: string;
  className?: string;
}) {
  if (shown < limit) return null;
  return (
    <p className={cn('text-xs text-muted-foreground', className)} data-testid="latest-only">
      {label ?? `The latest ${limit} ${what} are shown; older ones are not listed here.`}
    </p>
  );
}
