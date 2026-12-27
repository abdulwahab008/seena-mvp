/**
 * The first stop for the Tab key on every signed-in page: a link that jumps past the menu to the
 * page itself. It stays out of sight until it has keyboard focus.
 *
 * Each shell (staff, parent portal, student portal, platform) renders one as its first element and
 * gives its `<main>` the id below, with `tabIndex={-1}` so the jump also moves keyboard focus.
 * See docs/architecture.md, "Screens anyone can use".
 */
export const MAIN_CONTENT_ID = 'main-content';

export function SkipLink({ label = 'Skip to main content' }: { label?: string }) {
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      data-testid="skip-link"
      className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
    >
      {label}
    </a>
  );
}
