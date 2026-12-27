// PostgREST returns at most 1000 rows per request, so a list that must be complete pages through.
// The query passed in needs a stable order (end it on a unique column) or pages can overlap.
export async function allRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await fetchPage(from, from + 999);
    if (error) return { data: rows, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return { data: rows, error: null };
  }
}

/** How many ids one request carries. A uuid takes 39 characters of the address, so this is about 4 KB. */
export const IDS_PER_REQUEST = 100;

/**
 * The same, for a read filtered by a list of ids (`.in('student_id', ids)`).
 *
 * The ids travel in the address of the request, and an address has a length limit of its own: a
 * few hundred ids and the gateway refuses the request outright. So the ids are sent a batch at a
 * time, and each batch is read in full.
 *
 * Rows come back in the order of the query within a batch, and batches follow the order of `ids`;
 * a caller that needs one order across the whole list sorts the result itself. No ids, no request.
 */
export async function allRowsFor<T>(
  ids: readonly string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  const unique = [...new Set(ids)];
  for (let at = 0; at < unique.length; at += IDS_PER_REQUEST) {
    const batch = unique.slice(at, at + IDS_PER_REQUEST);
    const { data, error } = await allRows((from, to) => fetchPage(batch, from, to));
    rows.push(...data);
    if (error) return { data: rows, error };
  }
  return { data: rows, error: null };
}
