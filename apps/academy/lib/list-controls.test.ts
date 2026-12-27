import { describe, expect, it } from 'vitest';
import { ariaSort, filterUrl, listHref, nextSort, pageWindow, parseSort, shouldApplyOnChange, shouldApplyOnClear, sortParam, sortRows } from './list-controls';

const field = (over: Partial<Parameters<typeof shouldApplyOnChange>[0]>) => ({ tag: 'input', type: 'text', value: '', dateField: false, optedOut: false, ...over });

describe('filters that apply on change (audit UX-07)', () => {
  it('applies a choice at once: a dropdown, a tick box, a date', () => {
    expect(shouldApplyOnChange(field({ tag: 'select', type: null }))).toBe(true);
    expect(shouldApplyOnChange(field({ type: 'checkbox' }))).toBe(true);
    expect(shouldApplyOnChange(field({ type: 'radio' }))).toBe(true);
    expect(shouldApplyOnChange(field({ type: 'month', value: '2026-12' }))).toBe(true);
  });

  it('waits for Enter or the button on free text, so a half-typed name fetches nothing', () => {
    expect(shouldApplyOnChange(field({ type: 'text', value: 'Ahm' }))).toBe(false);
    expect(shouldApplyOnChange(field({ type: 'search', value: 'Ahm' }))).toBe(false);
    expect(shouldApplyOnChange(field({ type: null, value: 'Ahm' }))).toBe(false);
    expect(shouldApplyOnChange(field({ tag: 'textarea', type: null }))).toBe(false);
  });

  it('brings the list back when a search box is emptied, only if it was filtering', () => {
    expect(shouldApplyOnClear(field({ type: 'text', value: '' }), 'Khan')).toBe(true);
    expect(shouldApplyOnClear(field({ type: null, value: '' }), 'Khan')).toBe(true);
    expect(shouldApplyOnClear(field({ type: 'text', value: '' }), null)).toBe(false);
    expect(shouldApplyOnClear(field({ type: 'text', value: 'Kha' }), 'Khan')).toBe(false);
  });

  it('applies the app date field only when the date is whole or cleared', () => {
    expect(shouldApplyOnChange(field({ dateField: true, value: '2026-12-10' }))).toBe(true);
    expect(shouldApplyOnChange(field({ dateField: true, value: '' }))).toBe(true);
    expect(shouldApplyOnChange(field({ dateField: true, value: '10/12' }))).toBe(false);
    expect(shouldApplyOnChange(field({ dateField: true, value: '2026-12-1' }))).toBe(false);
  });

  it('leaves a field alone when it opted out', () => {
    expect(shouldApplyOnChange(field({ tag: 'select', type: null, optedOut: true }))).toBe(false);
  });

  it('builds the address the button would have led to, empty fields included', () => {
    expect(filterUrl(null, 'https://school.test/fees/defaulters?bucket=1-30&offset=50', [['class', ''], ['bucket', '31-60']])).toBe('/fees/defaulters?class=&bucket=31-60');
    expect(filterUrl('/students', 'https://school.test/dashboard', [['q', 'Ali Khan']])).toBe('/students?q=Ali+Khan');
    expect(filterUrl(null, 'https://school.test/students?q=x', [])).toBe('/students');
  });
});

describe('sorting by a column (audit UX-07)', () => {
  const allowed = ['name', 'gr', 'days'] as const;
  const usual = { key: 'gr', dir: 'asc' } as const;

  it('reads the order from the address', () => {
    expect(parseSort('name', allowed, usual)).toEqual({ key: 'name', dir: 'asc' });
    expect(parseSort('-days', allowed, usual)).toEqual({ key: 'days', dir: 'desc' });
    expect(parseSort(['-name', 'gr'], allowed, usual)).toEqual({ key: 'name', dir: 'desc' });
  });

  it('falls back to the usual order for a column the page does not offer', () => {
    expect(parseSort(undefined, allowed, usual)).toEqual(usual);
    expect(parseSort('', allowed, usual)).toEqual(usual);
    expect(parseSort('cnic', allowed, usual)).toEqual(usual);
    expect(parseSort('-password_hash', allowed, usual)).toEqual(usual);
    expect(parseSort('name;drop', allowed, usual)).toEqual(usual);
  });

  it('writes the order back the same way', () => {
    expect(sortParam({ key: 'name', dir: 'asc' })).toBe('name');
    expect(sortParam({ key: 'days', dir: 'desc' })).toBe('-days');
  });

  it('flips the column that is already the order, and starts any other in its natural direction', () => {
    expect(nextSort({ key: 'name', dir: 'asc' }, 'name')).toEqual({ key: 'name', dir: 'desc' });
    expect(nextSort({ key: 'name', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(nextSort({ key: 'name', dir: 'desc' }, 'gr')).toEqual({ key: 'gr', dir: 'asc' });
    expect(nextSort({ key: 'name', dir: 'asc' }, 'days', 'desc')).toEqual({ key: 'days', dir: 'desc' });
  });

  it('tells a screen reader which column is the order', () => {
    expect(ariaSort({ key: 'name', dir: 'asc' }, 'name')).toBe('ascending');
    expect(ariaSort({ key: 'name', dir: 'desc' }, 'name')).toBe('descending');
    expect(ariaSort({ key: 'name', dir: 'desc' }, 'gr')).toBe('none');
  });
});

describe('sorting a list read in full (audit UX-07)', () => {
  type Row = { id: number; name: string; amount: number | null; on: string | null };
  const rows: Row[] = [
    { id: 1, name: 'class 10', amount: 500, on: '2026-03-01' },
    { id: 2, name: 'Class 2', amount: null, on: null },
    { id: 3, name: 'class 2', amount: 1200, on: '2026-01-15' },
    { id: 4, name: 'Apple', amount: 500, on: '2026-02-01' },
  ];
  const by = { name: (r: Row) => r.name, amount: (r: Row) => r.amount, on: (r: Row) => r.on };
  const ids = (list: Row[]) => list.map((r) => r.id);

  it('orders text as people read it, ignoring case and taking numbers by value', () => {
    expect(ids(sortRows(rows, { key: 'name', dir: 'asc' }, by))).toEqual([4, 2, 3, 1]);
    expect(ids(sortRows(rows, { key: 'name', dir: 'desc' }, by))).toEqual([1, 2, 3, 4]);
  });

  it('orders numbers by value and keeps ties in the order they came in', () => {
    expect(ids(sortRows(rows, { key: 'amount', dir: 'desc' }, by))).toEqual([3, 1, 4, 2]);
    expect(ids(sortRows(rows, { key: 'amount', dir: 'asc' }, by))).toEqual([1, 4, 3, 2]);
  });

  it('puts an empty value last whichever way the column runs', () => {
    expect(ids(sortRows(rows, { key: 'on', dir: 'asc' }, by))).toEqual([3, 4, 1, 2]);
    expect(ids(sortRows(rows, { key: 'on', dir: 'desc' }, by))).toEqual([1, 4, 3, 2]);
  });

  it('leaves the list it was given as it was', () => {
    const copy = [...rows];
    sortRows(rows, { key: 'name', dir: 'asc' }, by);
    expect(rows).toEqual(copy);
  });
});

describe('addresses and pages (audit UX-07)', () => {
  it('keeps the filters, drops what is empty, and applies the change', () => {
    expect(listHref('/students', { q: 'Ali', cls: '', page: '3', status: undefined }, { sort: '-name', page: undefined })).toBe('/students?q=Ali&sort=-name');
    expect(listHref('/students', {}, {})).toBe('/students');
    expect(listHref('/students', { q: ['Ali', 'Sara'] })).toBe('/students?q=Ali');
  });

  it('works out the rows of a page', () => {
    expect(pageWindow(640, 50, 2)).toEqual({ page: 2, pages: 13, from: 50, first: 51, last: 100, total: 640 });
    expect(pageWindow(640, 50, 13)).toMatchObject({ page: 13, first: 601, last: 640 });
    expect(pageWindow(50, 50, 1)).toMatchObject({ page: 1, pages: 1, first: 1, last: 50 });
  });

  it('holds a page number inside the list', () => {
    expect(pageWindow(640, 50, 99)).toMatchObject({ page: 13, from: 600 });
    expect(pageWindow(640, 50, -4)).toMatchObject({ page: 1, from: 0 });
    expect(pageWindow(640, 50, Number.NaN)).toMatchObject({ page: 1 });
  });

  it('shows nothing to count for an empty list', () => {
    expect(pageWindow(0, 50, 1)).toEqual({ page: 1, pages: 1, from: 0, first: 0, last: 0, total: 0 });
  });
});
