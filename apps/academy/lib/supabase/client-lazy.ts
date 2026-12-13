/**
 * Loads the browser client only when a screen actually needs it.
 *
 * The Supabase browser client and its live-update code are about 62 kB
 * compressed. No screen needs them to draw: they are used after the page is
 * on screen (a live refresh) or after a click (an upload). Importing
 * `./client` at the top of a client component puts that weight in the page's
 * first download; calling this instead moves it to a separate download that
 * starts once the page is showing. Client components import this file, never
 * `./client` directly (lib/supabase/client-lazy.test.ts holds that rule).
 */
export async function loadSupabaseBrowser() {
  const { supabaseBrowser } = await import('./client');
  return supabaseBrowser();
}
