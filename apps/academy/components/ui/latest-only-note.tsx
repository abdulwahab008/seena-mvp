/**
 * For a history that shows only its newest entries. Once the list is as long as it is allowed to
 * be, this says so, so nobody takes "the latest 500" for "everything there is".
 */
export function LatestOnlyNote({ shown, limit, what = 'entries' }: { shown: number; limit: number; what?: string }) {
  if (shown < limit) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="latest-only-note">
      Showing the latest {limit.toLocaleString('en-PK')} {what}. Older ones are kept but not listed here.
    </p>
  );
}
