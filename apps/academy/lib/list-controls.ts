/**
 * The rules behind the shared list controls: filters that apply as they are changed, column
 * headings that sort, and the "Showing 51–100 of 640" line with Previous and Next.
 *
 * Everything here is plain arithmetic on the address of the page, so the same list can be
 * bookmarked, sent to a colleague, or opened again from the browser's history.
 */

// ---------------------------------------------------------------------------------------------
// Filters that apply on change
// ---------------------------------------------------------------------------------------------

export type ChangedField = {
  /** Lower-case tag name: `select`, `input`, … */
  tag: string;
  type: string | null;
  value: string;
  /** The app's own date field: a text box that holds `2026-12-10`. */
  dateField: boolean;
  /** `data-no-auto-submit`: a choice that means nothing until something else is filled in. */
  optedOut: boolean;
};

const CHOICE_INPUTS = ['checkbox', 'radio', 'date', 'month', 'week', 'time'];

/**
 * Whether a change to this field should refresh the list straight away.
 *
 * A choice does (a dropdown, a tick box, a date). Free text does not: a search box applies when
 * Enter or the button is pressed, so the list is not fetched for every half-typed name.
 */
export function shouldApplyOnChange(field: ChangedField): boolean {
  if (field.optedOut) return false;
  if (field.tag === 'select') return true;
  if (field.tag !== 'input') return false;
  if (CHOICE_INPUTS.includes((field.type ?? 'text').toLowerCase())) return true;
  // A date that is still being typed ("15/0") waits until it is whole or cleared.
  if (field.dateField) return field.value === '' || /^\d{4}-\d{2}-\d{2}$/.test(field.value);
  return false;
}

/**
 * The address a filter bar leads to: where the form points (or the page it is on) with the
 * form's fields as the query. The same address the browser builds when the button is pressed,
 * including fields left empty, so a page sees no difference between the two.
 */
/** A search box that has just been emptied: the list it was filtering comes back without a press on Clear. */
export function shouldApplyOnClear(field: ChangedField, applied: string | null): boolean {
  return field.tag === 'input' && ['text', 'search'].includes((field.type ?? 'text').toLowerCase()) && !field.optedOut && !field.dateField && field.value === '' && !!applied;
}

export function filterUrl(action: string | null, currentHref: string, entries: readonly (readonly [string, string])[]): string {
  const url = new URL(action || currentHref, currentHref);
  const params = new URLSearchParams();
  for (const [key, value] of entries) params.append(key, value);
  const query = params.toString();
  return url.pathname + (query ? `?${query}` : '');
}

// ---------------------------------------------------------------------------------------------
// Sorting by a column
// ---------------------------------------------------------------------------------------------

export type SortDir = 'asc' | 'desc';
export type Sort<K extends string> = { key: K; dir: SortDir };

/**
 * Reads `?sort=name` (A to Z) or `?sort=-name` (Z to A).
 *
 * Only the columns a page offers are accepted. Anything else, including a hand-typed address,
 * falls back to the page's usual order, so the address can never order by a column the page did
 * not mean to expose.
 */
export function parseSort<K extends string>(raw: string | string[] | undefined, allowed: readonly K[], fallback: Sort<K>): Sort<K> {
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (!text) return fallback;
  const dir: SortDir = text.startsWith('-') ? 'desc' : 'asc';
  const key = text.replace(/^-/, '');
  return (allowed as readonly string[]).includes(key) ? { key: key as K, dir } : fallback;
}

/** The address form of an order: `name` or `-name`. */
export function sortParam<K extends string>(sort: Sort<K>): string {
  return sort.dir === 'desc' ? `-${sort.key}` : sort.key;
}

/**
 * What a click on a heading asks for. A column that is already the order flips; any other column
 * starts in its natural direction (names A to Z, amounts and days largest first).
 */
export function nextSort<K extends string>(current: Sort<K>, key: K, firstDir: SortDir = 'asc'): Sort<K> {
  if (current.key !== key) return { key, dir: firstDir };
  return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
}

type SortValue = string | number | boolean | null | undefined;

const TEXT_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * A list read in full, in the order a heading asks for. `valueOf` gives, for each column the page
 * offers, the value a row sorts by (a name, an amount, an ISO date).
 *
 * Text compares as people read it: case is ignored and numbers inside it go by value ("Class 2"
 * before "Class 10", "A-9" before "A-10"). An empty value goes last whichever way the column
 * runs, so a missing date never heads the list. Rows that tie keep the order they came in, which
 * is the page's usual order.
 */
export function sortRows<T, K extends string>(rows: readonly T[], sort: Sort<K>, valueOf: Record<K, (row: T) => SortValue>): T[] {
  const read = valueOf[sort.key];
  const sign = sort.dir === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: read(row) }))
    .sort((a, b) => {
      const aEmpty = a.value === null || a.value === undefined || a.value === '';
      const bEmpty = b.value === null || b.value === undefined || b.value === '';
      if (aEmpty || bEmpty) return aEmpty === bEmpty ? a.index - b.index : aEmpty ? 1 : -1;
      const order =
        typeof a.value === 'string' && typeof b.value === 'string' ? TEXT_ORDER.compare(a.value, b.value) : Number(a.value) - Number(b.value);
      return order === 0 ? a.index - b.index : order * sign;
    })
    .map((entry) => entry.row);
}

/** For a heading cell: how a screen reader should announce the order. */
export function ariaSort<K extends string>(current: Sort<K>, key: K): 'ascending' | 'descending' | 'none' {
  if (current.key !== key) return 'none';
  return current.dir === 'asc' ? 'ascending' : 'descending';
}

// ---------------------------------------------------------------------------------------------
// Addresses and pages
// ---------------------------------------------------------------------------------------------

type Params = Record<string, string | string[] | undefined>;

/**
 * The same list with some of its settings changed. Settings that are empty are left out, and a
 * change set to `undefined` removes that setting (changing the order goes back to page one).
 */
export function listHref(pathname: string, current: Params, changes: Record<string, string | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (key in changes) continue;
    const text = Array.isArray(value) ? value[0] : value;
    if (text) params.set(key, text);
  }
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return pathname + (query ? `?${query}` : '');
}

export type PageWindow = {
  /** The page shown, held inside 1…pages. */
  page: number;
  pages: number;
  /** Zero-based position of the first row, for the query. */
  from: number;
  /** One-based positions for the "Showing 51–100 of 640" line. Both 0 when there is nothing. */
  first: number;
  last: number;
  total: number;
};

/** Where a page of a list starts and ends. A page number past the end shows the last page. */
export function pageWindow(total: number, pageSize: number, requested: number): PageWindow {
  const size = Math.max(1, Math.floor(pageSize));
  const count = Math.max(0, Math.floor(total));
  const pages = Math.max(1, Math.ceil(count / size));
  const page = Math.min(pages, Math.max(1, Math.floor(requested) || 1));
  const from = (page - 1) * size;
  return { page, pages, from, first: count === 0 ? 0 : from + 1, last: Math.min(count, from + size), total: count };
}
