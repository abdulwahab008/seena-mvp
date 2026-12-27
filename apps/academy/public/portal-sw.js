/*
 * The parent portal's offline copy (audit FE-03, UX-11).
 *
 * Off unless the parent turns it on, on their own phone, from the portal home
 * (components/portal/offline-copy.tsx). Then each portal page they open is kept on the phone, and
 * opened again from there when there is no connection, with a line saying it is the saved copy.
 *
 *  - Pages: the network first; the saved copy only when the network cannot be reached. A copy
 *    older than seven days is not shown.
 *  - The app's own code (/_next/static/, which never changes under a name) is kept so a saved page
 *    still works.
 *  - Nothing else: no address outside /portal, no other site, no form sent, no download.
 *  - The copies belong to one parent. The page tells this worker who is signed in; another person
 *    signing in on the phone, signing out, being sent to the sign-in page or turning the copy off
 *    deletes every saved page.
 */
const PAGES = 'portal-pages-v1';
const CODE = 'portal-code-v1';
const META = 'portal-meta-v1';
const OWNER_KEY = '/__portal-offline-owner';
const SAVED_AT = 'x-portal-saved-at';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Set by 'forget' (the box unticked, or the sign-in page): nothing more is kept, even by a task
// that was already running, until a parent is named again.
let stopped = false;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function forgetPages() {
  await caches.delete(PAGES);
}

async function forgetEverything() {
  stopped = true;
  await Promise.all([caches.delete(PAGES), caches.delete(CODE), caches.delete(META)]);
}

async function setOwner(id) {
  stopped = false;
  const meta = await caches.open(META);
  const stored = await meta.match(OWNER_KEY);
  const previous = stored ? await stored.text() : null;
  if (previous !== id) await forgetPages();
  await meta.put(OWNER_KEY, new Response(id));
}

async function keepCode(urls) {
  const code = await caches.open(CODE);
  await Promise.all(
    urls
      .filter((u) => {
        try {
          const url = new URL(u, self.location.origin);
          return url.origin === self.location.origin && url.pathname.startsWith('/_next/static/');
        } catch {
          return false;
        }
      })
      .map(async (u) => {
        if (stopped || (await code.match(u))) return;
        await code.add(u).catch(() => undefined);
      }),
  );
}

function isPortalPage(url) {
  return url.origin === self.location.origin && (url.pathname === '/portal' || url.pathname.startsWith('/portal/'));
}

/** Keep a page response, stamped with when it was kept. Only a whole portal page that loaded. */
async function keepPage(key, response) {
  const type = response.headers.get('content-type') || '';
  if (stopped || !response.ok || !type.includes('text/html')) return;
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT, String(Date.now()));
  const body = await response.blob();
  if (stopped) return;
  const pages = await caches.open(PAGES);
  await pages.put(key, new Response(body, { status: response.status, statusText: response.statusText, headers }));
}

/**
 * A page the parent reached by tapping a link, asked for by the page itself. It is loaded again
 * as a whole page with the parent's own session; a redirect (signed out, say) is not kept.
 */
async function savePage(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return;
  }
  if (!isPortalPage(url)) return;
  url.hash = '';
  try {
    const response = await fetch(url.href, { credentials: 'same-origin', redirect: 'manual', headers: { Accept: 'text/html' } });
    await keepPage(url.href, response);
  } catch {
    // no connection: the copy already kept, if any, stays
  }
}

// One message at a time, in the order sent: a change of parent deletes the kept pages before the
// next page is kept, never after.
let queue = Promise.resolve();
function inOrder(task) {
  queue = queue.then(task).catch(() => undefined);
  return queue;
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'owner' && typeof data.id === 'string') event.waitUntil(inOrder(() => setOwner(data.id)));
  else if (data.type === 'code' && Array.isArray(data.urls)) event.waitUntil(inOrder(() => keepCode(data.urls)));
  else if (data.type === 'save' && typeof data.url === 'string') event.waitUntil(inOrder(() => savePage(data.url)));
  else if (data.type === 'forget') event.waitUntil(inOrder(forgetEverything));
});

function offlinePage() {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>No connection</title></head>' +
    '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5">' +
    '<h1 style="font-size:1.25rem">No internet connection</h1>' +
    '<p>This page has not been saved on this phone yet. Open it once while you are online and it will be here next time.</p>' +
    '<p dir="rtl" lang="ur">انٹرنیٹ کنکشن نہیں ہے۔ یہ صفحہ ابھی اس فون پر محفوظ نہیں ہوا۔ آن لائن ہوتے ہوئے اسے ایک بار کھولیں، اگلی بار یہ یہاں موجود ہوگا۔</p>' +
    '</body></html>';
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function page(request) {
  const key = request.url;
  try {
    // A redirect comes back unopened (to the sign-in page, say) and is passed on as it is. The
    // sign-in page itself deletes the saved pages (components/portal/offline-copy.tsx).
    const response = await fetch(request);
    await keepPage(key, response.clone());
    return response;
  } catch {
    const pages = await caches.open(PAGES);
    const saved = await pages.match(key);
    if (saved && Date.now() - Number(saved.headers.get(SAVED_AT) || 0) < MAX_AGE_MS) return saved;
    if (saved) await pages.delete(key);
    return offlinePage();
  }
}

async function code(request) {
  const store = await caches.open(CODE);
  const hit = await store.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await store.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(code(request));
    return;
  }
  // Only whole-page loads of the portal. A page's data request (RSC) goes to the network as usual;
  // without a connection it fails and the app falls back to loading the whole page, answered here.
  if (request.mode === 'navigate' && isPortalPage(url)) {
    event.respondWith(page(request));
  }
});
