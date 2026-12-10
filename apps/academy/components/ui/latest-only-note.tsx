/**
 * For a history that shows only its newest entries. Once the list is as long as it is allowed to
 * be, this says so, so nobody takes "the latest 500" for "everything there is".
 *
 * Put it under any list that is read with a fixed limit and has no Previous/Next of its own.
 */
export function LatestOnlyNote({
  shown,
  limit,
  what = 'entries',
  first = false,
}: {
  shown: number;
  limit: number;
  what?: string;
  /** For a list in name or due-date order, where the rows left out are not "older", just further down. */
  first?: boolean;
}) {
  if (shown < limit) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="latest-only-note">
      {first
        ? `Showing the first ${limit.toLocaleString('en-PK')} ${what}. Search or filter to find the others.`
        : `Showing the latest ${limit.toLocaleString('en-PK')} ${what}. Older ones are kept but not listed here.`}
    </p>
  );
}
