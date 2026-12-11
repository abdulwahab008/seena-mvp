// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { LatestOnlyNote } from './latest-only-note';

/** What the note says: the text of the paragraph it returns, or null when it shows nothing. */
function said(props: Parameters<typeof LatestOnlyNote>[0]): string | null {
  const el = LatestOnlyNote(props) as { props: { children: string } } | null;
  return el ? el.props.children : null;
}

describe('LatestOnlyNote', () => {
  it('says nothing while the list is shorter than its limit', () => {
    expect(said({ shown: 0, limit: 200 })).toBeNull();
    expect(said({ shown: 199, limit: 200, what: 'emails' })).toBeNull();
  });

  it('says the list is cut short once it is as long as it may be', () => {
    expect(said({ shown: 200, limit: 200, what: 'emails' })).toBe('Showing the latest 200 emails. Older ones are kept but not listed here.');
    expect(said({ shown: 1000, limit: 1000 })).toBe('Showing the latest 1,000 entries. Older ones are kept but not listed here.');
  });

  it('speaks of the first rows for a list in name or due-date order', () => {
    expect(said({ shown: 300, limit: 300, what: 'contacts by name', first: true })).toBe(
      'Showing the first 300 contacts by name. Search or filter to find the others.',
    );
  });

  it('takes a second sentence of its own where the usual one does not fit', () => {
    expect(said({ shown: 100, limit: 100, what: 'unsettled payments', first: true, hint: 'The rest appear here as these are settled.' })).toBe(
      'Showing the first 100 unsettled payments. The rest appear here as these are settled.',
    );
    expect(said({ shown: 500, limit: 500, what: 'lessons in these dates', hint: 'Choose a shorter span of dates to see the others.' })).toBe(
      'Showing the latest 500 lessons in these dates. Choose a shorter span of dates to see the others.',
    );
  });
});
