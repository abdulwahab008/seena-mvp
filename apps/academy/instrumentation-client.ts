import { NAVIGATION_START_EVENT } from '@/lib/navigation-progress';

/**
 * Called by Next.js the moment an in-app navigation starts (a link, a form that changes the
 * address, the back button), before the new page has been fetched. It only announces the fact;
 * components/navigation-progress.tsx draws the bar.
 */
export function onRouterTransitionStart(url: string) {
  window.dispatchEvent(new CustomEvent(NAVIGATION_START_EVENT, { detail: url }));
}
