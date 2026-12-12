import { describe, expect, it } from 'vitest';
import { pageNumber, pageOf, readPage } from './read-page';

// A list of `total` numbered rows, read the way PostgREST answers `.range(from, to)` with a count:
// a range that starts past the last row (other than the first page of an empty list) is refused
// with a 416 and no count.
function table(total: number) {
  const calls: [number, number][] = [];
  const read = async (from: number, to: number) => {
    calls.push([from, to]);
    if (from > 0 && from >= total) return { data: null, count: null, error: { code: 'PGRST103', message: 'Requested range not satisfiable' } };
    const rows = Array.from({ length: total }, (_, i) => i + 1).slice(from, to + 1);
    return { data: rows, count: total, error: null };
  };
  return { read, calls };
}

describe('readPage', () => {
  it('reads the page asked for and says where it sits', async () => {
    const t = table(120);
    const { rows, window } = await readPage(t.read, '2', 50);
    expect(rows[0]).toBe(51);
    expect(rows).toHaveLength(50);
    expect(window).toMatchObject({ page: 2, pages: 3, first: 51, last: 100, total: 120 });
    expect(t.calls).toEqual([[50, 99]]);
  });

  it('reads the last page when the page asked for is past the end', async () => {
    const t = table(60);
    const { rows, window } = await readPage(t.read, '5', 50);
    expect(rows).toEqual(Array.from({ length: 10 }, (_, i) => 51 + i));
    expect(window).toMatchObject({ page: 2, pages: 2, first: 51, last: 60 });
    // Refused past the end, then page 1 for the count, then the last page.
    expect(t.calls).toEqual([
      [200, 249],
      [0, 49],
      [50, 99],
    ]);
  });

  it('reads page 1 for a missing or nonsense page number', async () => {
    for (const asked of [undefined, '', 'abc', '-3', '0', '1.7']) {
      const t = table(10);
      const { window } = await readPage(t.read, asked, 50);
      expect(window.page).toBe(1);
      expect(t.calls).toEqual([[0, 49]]);
    }
  });

  it('takes the first value when a page number is given twice', async () => {
    const t = table(200);
    const { window } = await readPage(t.read, ['3', '1'], 50);
    expect(window.page).toBe(3);
  });

  it('shows an empty list as page 1 of 1', async () => {
    const t = table(0);
    const { rows, window } = await readPage(t.read, '4', 50);
    expect(rows).toEqual([]);
    expect(window).toMatchObject({ page: 1, pages: 1, first: 0, last: 0, total: 0 });
    expect(t.calls).toEqual([
      [150, 199],
      [0, 49],
    ]);

    const once = table(0);
    await readPage(once.read, undefined, 50);
    expect(once.calls).toEqual([[0, 49]]);
  });

  it('passes an error on and does not read again', async () => {
    const calls: number[] = [];
    const read = async (from: number) => {
      calls.push(from);
      return { data: null, count: null, error: { message: 'permission denied' } };
    };
    const { rows, error } = await readPage<number>(read, '3', 50);
    expect(rows).toEqual([]);
    expect(error?.message).toBe('permission denied');
    expect(calls).toEqual([100]);
  });
});

describe('pageOf', () => {
  const rows = Array.from({ length: 120 }, (_, i) => i + 1);

  it('cuts the page asked for out of a list already read', () => {
    const { rows: page, window } = pageOf(rows, '3', 50);
    expect(page).toEqual(rows.slice(100));
    expect(window).toMatchObject({ page: 3, pages: 3, first: 101, last: 120, total: 120 });
  });

  it('shows the last page for a page past the end, and page 1 for nonsense', () => {
    expect(pageOf(rows, '9', 50).window.page).toBe(3);
    expect(pageOf(rows, 'abc', 50).rows[0]).toBe(1);
    expect(pageOf([], '2', 50)).toEqual({ rows: [], window: { page: 1, pages: 1, from: 0, first: 0, last: 0, total: 0 } });
  });
});

describe('pageNumber', () => {
  it('reads a whole page number from 1', () => {
    expect([pageNumber('4'), pageNumber(['2', '5']), pageNumber('0'), pageNumber('-3'), pageNumber(undefined), pageNumber('2.9')]).toEqual([4, 2, 1, 1, 1, 2]);
  });
});
