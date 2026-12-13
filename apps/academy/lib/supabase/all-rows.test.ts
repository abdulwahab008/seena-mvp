import { describe, expect, it } from 'vitest';
import { IDS_PER_REQUEST, allRows, allRowsFor } from './all-rows';

describe('allRows', () => {
  it('keeps fetching 1000-row pages until a short page', async () => {
    const source = Array.from({ length: 2345 }, (_, i) => i);
    const calls: number[] = [];
    const { data, error } = await allRows(async (from, to) => {
      calls.push(from);
      return { data: source.slice(from, to + 1), error: null };
    });
    expect(error).toBeNull();
    expect(data).toEqual(source);
    expect(calls).toEqual([0, 1000, 2000]);
  });

  it('asks once more when the last page is exactly full, and stops on the empty page', async () => {
    const source = Array.from({ length: 2000 }, (_, i) => i);
    const calls: number[] = [];
    const { data } = await allRows(async (from, to) => {
      calls.push(from);
      return { data: source.slice(from, to + 1), error: null };
    });
    expect(data).toHaveLength(2000);
    expect(calls).toEqual([0, 1000, 2000]);
  });

  it('stops at the first error and hands back what it has', async () => {
    const { data, error } = await allRows<number>(async (from) =>
      from === 0 ? { data: Array.from({ length: 1000 }, (_, i) => i), error: null } : { data: null, error: { message: 'refused' } },
    );
    expect(error?.message).toBe('refused');
    expect(data).toHaveLength(1000);
  });
});

describe('allRowsFor', () => {
  // 250 parents with 9 rows each: more ids than one request carries, and more rows than one page.
  const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`);
  const rowsOf = (batch: string[]) => batch.flatMap((id) => Array.from({ length: 9 }, (_, n) => ({ id, n })));

  it('sends the ids a batch at a time and reads every batch in full', async () => {
    const batches: number[] = [];
    const { data, error } = await allRowsFor(ids, async (batch, from, to) => {
      if (from === 0) batches.push(batch.length);
      return { data: rowsOf(batch).slice(from, to + 1), error: null };
    });
    expect(error).toBeNull();
    expect(batches).toEqual([IDS_PER_REQUEST, IDS_PER_REQUEST, 50]);
    expect(data).toHaveLength(250 * 9);
    expect(new Set(data.map((r) => r.id)).size).toBe(250);
  });

  it('pages inside a batch that holds more than 1000 rows', async () => {
    const calls: number[] = [];
    const { data } = await allRowsFor(['a'], async (_batch, from, to) => {
      calls.push(from);
      return { data: Array.from({ length: 1500 }, (_, i) => i).slice(from, to + 1), error: null };
    });
    expect(data).toHaveLength(1500);
    expect(calls).toEqual([0, 1000]);
  });

  it('makes no request for an empty list and sends a repeated id once', async () => {
    let calls = 0;
    const none = await allRowsFor([], async () => {
      calls += 1;
      return { data: [], error: null };
    });
    expect(none).toEqual({ data: [], error: null });
    expect(calls).toBe(0);

    const seen: string[][] = [];
    await allRowsFor(['a', 'b', 'a'], async (batch) => {
      seen.push(batch);
      return { data: [], error: null };
    });
    expect(seen).toEqual([['a', 'b']]);
  });

  it('stops at the first batch that fails', async () => {
    let calls = 0;
    const { error } = await allRowsFor(ids, async () => {
      calls += 1;
      return calls === 2 ? { data: null, error: { message: 'refused' } } : { data: [], error: null };
    });
    expect(error?.message).toBe('refused');
    expect(calls).toBe(2);
  });
});
