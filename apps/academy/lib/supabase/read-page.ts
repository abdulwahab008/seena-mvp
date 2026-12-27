import { pageWindow, type PageWindow } from '@/lib/list-controls';

/** What a Supabase read made with `{ count: 'exact' }` answers. */
type CountedRead<T> = { data: T[] | null; count: number | null; error: { message: string; code?: string } | null };

/** PostgREST's answer to a range that starts past the last row: an error, not an empty page. */
const PAST_THE_END = 'PGRST103';

/** How many rows a list shows on one page, unless a screen has a reason to show more. */
export const PAGE_SIZE = 50;

/**
 * One page of a list and where it sits in the whole (audit UX-07). `read` makes the query for the
 * rows from `from` to `to` (both counted from 0, as `.range()` takes them) with
 * `{ count: 'exact' }`, so the pager can say "Showing 51–100 of 640".
 *
 * A page number past the end, from a link kept after rows were removed, reads the last page
 * instead of showing an empty list under "page 3 of 2". The database refuses such a range outright
 * (HTTP 416) without saying how many rows there are, so the first page is read for the count and
 * then the last. A page number that is not a number reads page 1.
 */
export async function readPage<T>(
  read: (from: number, to: number) => PromiseLike<CountedRead<T>>,
  requested: unknown,
  pageSize: number = PAGE_SIZE,
): Promise<{ rows: T[]; window: PageWindow; error: { message: string } | null }> {
  const size = Math.max(1, Math.floor(pageSize));
  const asked = pageNumber(requested);
  let from = (asked - 1) * size;
  let result = await read(from, from + size - 1);
  if (result.error?.code === PAST_THE_END && from > 0) {
    from = 0;
    result = await read(0, size - 1);
  }
  let window = pageWindow(result.count ?? 0, size, asked);
  if (!result.error && window.from !== from) {
    result = await read(window.from, window.from + size - 1);
    window = pageWindow(result.count ?? 0, size, window.page);
  }
  return { rows: result.data ?? [], window, error: result.error };
}

/** The page number a `?page=` value asks for: a whole number from 1, or 1 for anything else. */
export function pageNumber(requested: unknown): number {
  return Math.max(1, Math.floor(Number(Array.isArray(requested) ? requested[0] : requested)) || 1);
}

/**
 * One page of rows already read in full. For a list whose rows are chosen after reading (an entry
 * replaced by a later one drops out, say), which a paged query cannot do.
 */
export function pageOf<T>(rows: readonly T[], requested: unknown, pageSize: number = PAGE_SIZE): { rows: T[]; window: PageWindow } {
  const window = pageWindow(rows.length, pageSize, pageNumber(requested));
  return { rows: rows.slice(window.from, window.from + Math.max(1, Math.floor(pageSize))), window };
}
