import * as React from 'react';
import { TableScroll } from './table-scroll';
import { cn } from '@/lib/utils';

/**
 * Wrapper owns the horizontal scroll so a wide table never widens the page.
 * Every table in the app must be inside one — see the responsive rule in the
 * UI guidelines: the body scrolls, the document does not.
 */
export const Table = React.forwardRef<
  HTMLTableElement,
  // `compact` gives tighter cells, for a dense list: a wide one (ten columns or more), so it still
  // fits a laptop screen without scrolling sideways; a sheet with a row per student; or a small
  // table repeated down a page (a result card per student, a grade scale per board).
  React.TableHTMLAttributes<HTMLTableElement> & { compact?: boolean }
>(({ className, compact, ...props }, ref) => (
  <TableScroll>
    <table
      ref={ref}
      className={cn('w-full caption-bottom text-sm', compact && '[&_td]:py-2 sm:[&_td]:px-2.5 sm:[&_th]:px-2.5', className)}
      {...props}
    />
  </TableScroll>
));
Table.displayName = 'Table';

export const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead ref={ref} className={cn('[&_tr]:border-b', className)} {...props} />
));
TableHeader.displayName = 'TableHeader';

export const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn('[&_tr:last-child]:border-0', className)} {...props} />
));
TableBody.displayName = 'TableBody';

export const TableFooter = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn('border-t bg-muted/40 font-medium [&>tr]:last:border-b-0', className)}
    {...props}
  />
));
TableFooter.displayName = 'TableFooter';

export const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn('border-b transition-colors hover:bg-muted/40 data-[state=selected]:bg-muted', className)}
    {...props}
  />
));
TableRow.displayName = 'TableRow';

export const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }
>(({ className, numeric, scope = 'col', ...props }, ref) => (
  <th
    ref={ref}
    // A header cell says which way it heads: down its column unless the caller says `scope="row"`.
    scope={scope}
    className={cn(
      // Tighter at the sides on a phone, so a four-column list fits a narrow screen.
      'h-11 whitespace-nowrap px-2 text-start align-middle text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:px-4',
      numeric && 'numeric text-end',
      className,
    )}
    {...props}
  />
));
TableHead.displayName = 'TableHead';

export const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }
>(({ className, numeric, ...props }, ref) => (
  <td
    ref={ref}
    className={cn('px-2 py-3 align-middle sm:px-4', numeric && 'numeric text-end', className)}
    {...props}
  />
));
TableCell.displayName = 'TableCell';

export const TableCaption = React.forwardRef<
  HTMLTableCaptionElement,
  React.HTMLAttributes<HTMLTableCaptionElement>
>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn('mt-4 text-sm text-muted-foreground', className)} {...props} />
));
TableCaption.displayName = 'TableCaption';
