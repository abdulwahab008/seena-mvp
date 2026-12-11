/**
 * For a history that shows only its newest entries. Once the list is as long as it is allowed to
 * be, this says so, so nobody takes "the latest 500" for "everything there is".
 *
 * Put it under any list that is read with a fixed limit and has no Previous/Next of its own.
 * `lib/design-rules.test.ts` fails when a page reads 100 rows or more with a fixed limit and
 * carries neither this note nor a pager.
 */
export function LatestOnlyNote({
  shown,
  limit,
  what = 'entries',
  first = false,
  hint,
}: {
  shown: number;
  limit: number;
  what?: string;
  /** For a list in name or due-date order, where the rows left out are not "older", just further down. */
  first?: boolean;
  /** The second sentence, when the usual one does not fit (a list with no search, a queue that empties). */
  hint?: string;
}) {
  if (shown < limit) return null;
  const count = limit.toLocaleString('en-PK');
  return (
    <p className="text-sm text-muted-foreground" data-testid="latest-only-note">
      {first
        ? `Showing the first ${count} ${what}. ${hint ?? 'Search or filter to find the others.'}`
        : `Showing the latest ${count} ${what}. ${hint ?? 'Older ones are kept but not listed here.'}`}
    </p>
  );
}
