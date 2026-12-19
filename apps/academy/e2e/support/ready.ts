import type { Page } from '@playwright/test';

/**
 * Wait until the page on screen can be used (audit TEST-01).
 *
 * The page's HTML has fully arrived (a streamed page included) and React has taken over every
 * control on it: each button, field, list and form. Before that, a click on a button only runs
 * what the bare HTML does, and a typed value can be wiped when React takes over the field.
 *
 * This replaces waiting for the network to go quiet, which waited for things a test does not
 * need (a picture, a background check) and nothing after the first quiet moment of a page: after
 * a click inside the app it returned at once.
 *
 * Use it after `goto` and `reload`. After a click that changes the page, wait for what the next
 * step needs (`expect(...).toBeVisible()`, `toHaveURL`); Playwright waits for each element anyway.
 */
export async function pageReady(page: Page, timeout = 30_000): Promise<void> {
  await page.waitForFunction(
    () => {
      if (document.readyState !== 'complete') return false;
      const keyOf = (el: Element, prefix: string) => Object.keys(el).find((k) => k.startsWith(prefix));
      // React has drawn the page itself (the root layout draws <body>).
      if (!keyOf(document.body, '__reactFiber$')) return false;
      const attached = (el: Element) => {
        if (keyOf(el, '__reactFiber$')) return true;
        // Markup React was handed as a string (a circular's text, say) is never React's to take over.
        for (let p = el.parentElement; p; p = p.parentElement) {
          const props = keyOf(p, '__reactProps$');
          if (props) return Boolean((p as unknown as Record<string, { dangerouslySetInnerHTML?: unknown }>)[props]?.dangerouslySetInnerHTML);
        }
        return false;
      };
      // Hidden inputs are left out: React writes some for a form's server action and never takes them over.
      for (const el of document.querySelectorAll('button, input:not([type="hidden"]), select, textarea, form')) {
        if (!attached(el)) return false;
      }
      return true;
    },
    undefined,
    { timeout },
  );
}

/** Switches the sidebar from the short menu to the full one, for a test about the full menu. Remembered for this person. */
export async function showFullMenu(page: Page): Promise<void> {
  const toggle = page.getByTestId('nav-mode').first();
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await page.locator('[data-testid="nav-mode"][aria-pressed="true"]').first().waitFor();
}

/** Open a folded part of a page (a `Foldaway`) by its test id; one already open stays open. */
export async function openFold(page: Page, testId: string): Promise<void> {
  await pageReady(page);
  await page.getByTestId(testId).evaluate((d) => {
    (d as HTMLDetailsElement).open = true;
  });
}
