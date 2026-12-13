'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { t, type Lang } from '@/lib/i18n/messages';

/**
 * The parent portal's offline copy (audit FE-03, UX-11): a choice at the foot of every portal page,
 * a line at the top when the phone has no connection, and the clean-up on the sign-in page.
 *
 * The saving itself is done by public/portal-sw.js. It is off until the parent ticks the box, and
 * the choice belongs to that parent on that phone: another person signing in there does not
 * inherit it, and their pages are not saved.
 */

const CHOICE = 'portal-offline-copy';
const WORKER = '/portal-sw.js';
// '/portal' and not '/portal/': the portal's home is /portal itself.
const SCOPE = '/portal';
const SAVED = ['portal-pages-v1', 'portal-code-v1', 'portal-meta-v1'];

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'caches' in window;

/**
 * Delete every saved page and stop saving. `keepChoice` leaves the parent's tick in place, so the
 * copy starts again when they sign back in (the sign-in page uses it); turning the copy off does not.
 */
export async function forgetOfflineCopy({ keepChoice = false }: { keepChoice?: boolean } = {}): Promise<void> {
  if (!supported()) return;
  if (!keepChoice) {
    try {
      localStorage.removeItem(CHOICE);
    } catch {
      // private browsing: nothing was stored
    }
  }
  const registrations = (await navigator.serviceWorker.getRegistrations()).filter((r) => new URL(r.scope).pathname.startsWith('/portal'));
  // The worker may still be keeping a page: told first, it deletes everything after that and keeps nothing more.
  for (const r of registrations) r.active?.postMessage({ type: 'forget' });
  await Promise.all(registrations.map((r) => r.unregister()));
  await Promise.all(SAVED.map((name) => caches.delete(name)));
}

/** The worker once it is running (a new one installs first). */
async function runningWorker(registration: ServiceWorkerRegistration | undefined): Promise<ServiceWorker | null> {
  if (!registration) return null;
  if (registration.active) return registration.active;
  const pending = registration.installing ?? registration.waiting;
  if (!pending) return null;
  await new Promise<void>((resolve) => {
    const settled = () => {
      if (pending.state !== 'activated' && pending.state !== 'redundant') return;
      pending.removeEventListener('statechange', settled);
      resolve();
    };
    pending.addEventListener('statechange', settled);
    settled();
  });
  return registration.active;
}

/** The app's code files this page has loaded so far, so a kept copy of it still works offline. */
function codeFiles(): string[] {
  const loaded = performance.getEntriesByType('resource').map((entry) => entry.name);
  const scripts = Array.from(document.scripts, (s) => s.src).filter(Boolean);
  const styles = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'), (l) => l.href);
  return [...new Set([...loaded, ...scripts, ...styles])];
}

/**
 * Tell the worker to keep the page on screen and the code it uses. The worker cannot see this
 * page load for itself: a page reached by tapping a link is drawn without one, and a parent who
 * has just signed in is still, to the browser, on the sign-in page, which the worker does not cover.
 */
function keepThisPage(worker: ServiceWorker) {
  const url = new URL(window.location.href);
  url.hash = '';
  worker.postMessage({ type: 'save', url: url.href });
  worker.postMessage({ type: 'code', urls: codeFiles() });
}

async function saveThisPage(): Promise<void> {
  const worker = await runningWorker(await navigator.serviceWorker.getRegistration(SCOPE));
  if (worker) keepThisPage(worker);
}

async function startSaving(userId: string): Promise<void> {
  const worker = await runningWorker(await navigator.serviceWorker.register(WORKER, { scope: SCOPE }));
  if (!worker) return;
  // First, so a change of parent deletes the last one's pages before anything of this one's is kept.
  worker.postMessage({ type: 'owner', id: userId });
  keepThisPage(worker);
}

function chosenBy(userId: string): boolean {
  try {
    return localStorage.getItem(CHOICE) === userId;
  } catch {
    return false;
  }
}

/** The tick box at the foot of every portal page; it also keeps the saving in step with the choice. */
export function OfflineCopy({ userId, lang }: { userId: string; lang: Lang }) {
  const [available, setAvailable] = useState(false);
  const [on, setOn] = useState(false);
  const [started, setStarted] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    if (!supported()) return;
    setAvailable(true);
    const chosen = chosenBy(userId);
    setOn(chosen);
    if (chosen) {
      startSaving(userId)
        .then(() => setStarted(true))
        .catch(() => undefined);
    }
    // Someone else's choice, or none: nothing of this person's is saved.
    else void forgetOfflineCopy({ keepChoice: true });
  }, [userId]);

  // Each page the parent moves to while the copy is on.
  useEffect(() => {
    if (on && started) void saveThisPage().catch(() => undefined);
  }, [on, started, pathname]);

  if (!available) return null;
  return (
    <label className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="offline-copy">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-primary"
        checked={on}
        data-testid="offline-copy-toggle"
        onChange={async (e) => {
          const want = e.target.checked;
          setOn(want);
          if (want) {
            try {
              localStorage.setItem(CHOICE, userId);
              await startSaving(userId);
              setStarted(true);
            } catch {
              setOn(false);
            }
          } else {
            setStarted(false);
            await forgetOfflineCopy();
          }
        }}
      />
      <span>
        <span className="block font-medium text-foreground">{t(lang, 'offline.keep')}</span>
        {t(lang, 'offline.keepHelp')}
      </span>
    </label>
  );
}

/** The line at the top of a portal page opened without a connection. */
export function OfflineNotice({ lang }: { lang: Lang }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => {
      if (!navigator.onLine) return setOffline(true);
      setOffline(false);
      // The browser can say "online" while nothing gets through (Wi-Fi with no internet, some
      // browsers once a kept copy is shown). With a kept copy on, ask the server too: a small file
      // the offline worker never answers for.
      if (!navigator.serviceWorker?.controller) return;
      fetch('/portal-sw.js', { method: 'HEAD', cache: 'no-store' }).then(
        (r) => setOffline(!r.ok),
        () => setOffline(true),
      );
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (!offline) return null;
  return (
    <p role="status" className="mb-3 rounded-md border border-warning/40 bg-warning-muted p-2 text-sm text-foreground" data-testid="offline-notice">
      {t(lang, 'offline.notice')}
    </p>
  );
}

/** On the sign-in page: whoever signs in next does not see the last person's saved pages. */
export function ForgetPortalCopy() {
  useEffect(() => {
    void forgetOfflineCopy({ keepChoice: true });
  }, []);
  return null;
}
