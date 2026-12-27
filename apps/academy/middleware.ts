import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { loginUrlFor, PATHNAME_HEADER, safeRedirectTo } from '@/lib/auth/redirect';
import { TWO_STEP_PATH, TWO_STEP_SETUP_PATH, pendingStep, stepPath, tokenClaims } from '@/lib/auth/two-step';
import { NONCE_HEADER, contentSecurityPolicy, newNonce } from '@/lib/security-headers';
import { captchaSettings, isCaptchaPage } from '@/lib/auth/captcha';

/**
 * Refreshes the Supabase auth session cookie on every request (per
 * @supabase/ssr's documented Next.js pattern) so a Server Component never
 * sees a stale/expired token, AND gates every non-public route.
 *
 * The gate is DEFAULT-DENY: anything not matched by PUBLIC_ROUTES below needs
 * a session. Layout-level checks alone were not enough —
 *
 *   - Layouts do not run for route handlers, so every `app/**\/route.ts` sat
 *     outside (app)/layout.tsx's redirect no matter where it lived in the
 *     tree (app/(app)/students/import/template/route.ts was exactly this).
 *   - A new page added under app/(app)/ is only protected for as long as
 *     nobody moves it; a new top-level directory is not protected at all.
 *
 * Layout checks stay where they are — they still own the tenant/campus rules
 * this file has no business knowing — but they are now the second layer
 * rather than the only one.
 */

const HEALTH_PATH = '/api/health';

/** Exact paths reachable with no session. */
const PUBLIC_PATHS = new Set([
  '/',
  '/login',
  '/login/otp',
  '/sign-up',
  '/register-school',
  '/guardian/claim',
  '/forgot-password',
  '/reset-password',
  '/api/auth/sign-out',
  // The uptime check: no session, no secret, and nothing private in its answer.
  HEALTH_PATH,
  // The "add to home screen" description (app/manifest.ts): the app's name, colours and icons,
  // the same for everyone. A browser asks for it without the session cookie.
  '/manifest.webmanifest',
  // The parent portal's offline worker (public/portal-sw.js): one file, the same for everyone. A
  // browser checks it for a newer copy on its own, with or without a session.
  '/portal-sw.js',
]);

/**
 * Prefixes reachable with no session, each for a specific reason:
 *  - /apply, /api/public-enquiry  — the public admissions form (FR-B02);
 *    fn_public_school_info / submit_public_enquiry are granted to anon.
 *  - /accept-invite, /guardian/activate — pre-account surfaces; the visitor
 *    cannot have a session yet, and the URL token is the credential.
 *  - /api/internal/ — worker endpoints (FR-S08) with no user session; each route
 *    authenticates with EXPORT_WORKER_SECRET and rejects everything without it.
 *  - /api/branding-asset — deliberately session-less signed-URL minting
 *    (FR-A18 AC5), asserted by e2e/tenant-branding-assets.spec.ts.
 *  - /api/certificates/share/ — FR-T06: a 7-day opaque link a guardian opens from
 *    WhatsApp's in-app browser, so there can be no login wall. The token (stored
 *    only as a hash) is the credential.
 *  - /verify/ — FR-T10: public certificate verification by QR; deliberately
 *    unauthenticated, rate limited and enumeration-resistant in the database.
 */
const PUBLIC_PREFIXES = [
  '/apply/',
  '/accept-invite/',
  '/guardian/activate/',
  '/api/public-enquiry/',
  '/api/branding-asset/',
  '/api/calendar/feed/',
  '/api/webhooks/',
  '/api/internal/',
  '/api/certificates/share/',
  '/verify/',
];

/** What an account still on a temporary password may reach. */
const PASSWORD_CHANGE_PATHS = new Set(['/change-password', '/api/auth/sign-out']);

/** What a session that still owes its second step may reach. */
const TWO_STEP_PATHS = new Set([TWO_STEP_PATH, TWO_STEP_SETUP_PATH, '/api/auth/sign-out']);

function isPublic(pathname: string) {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PATHNAME_HEADER, `${pathname}${search}`);

  // Pages get a content security policy with a one-time value. Next.js reads it from the request
  // and marks its own scripts with it; the same policy goes back on the response, so the browser
  // runs those scripts and nothing else. API routes answer with data or files, not pages, and keep
  // only the fixed headers from next.config.mjs.
  const nonce = pathname.startsWith('/api/') ? null : newNonce();
  const csp = nonce
    ? contentSecurityPolicy(nonce, {
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        development: process.env.NODE_ENV !== 'production',
        // Only the sign-in screens let the provider in; every other page allows no frame at all.
        captcha: isCaptchaPage(pathname) ? captchaSettings()?.provider : null,
      })
    : null;
  // Never trust a value the browser sent under this name.
  requestHeaders.delete(NONCE_HEADER);
  if (csp && nonce) {
    requestHeaders.set('Content-Security-Policy', csp);
    // For a page that writes its own inline <script>: (await headers()).get('x-nonce').
    requestHeaders.set(NONCE_HEADER, nonce);
  }
  const nextArg = { request: { headers: requestHeaders } };
  const page = () => {
    const next = NextResponse.next(nextArg);
    if (csp) next.headers.set('Content-Security-Policy', csp);
    return next;
  };

  let response = page();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl?.trim() || !anonKey?.trim()) {
    // Only the public uptime probe can report the outage without a session
    // client. All other requests must stop here until auth is configured.
    if (pathname === HEALTH_PATH && (request.method === 'GET' || request.method === 'HEAD')) return response;
    const unavailable = { status: 503, headers: { 'Cache-Control': 'no-store' } };
    const message = 'Classora is temporarily unavailable. Please try again later.';
    return pathname.startsWith('/api/')
      ? NextResponse.json({ error: message }, unavailable)
      : new NextResponse(message, unavailable);
  }

  const supabase = createServerClient(
    supabaseUrl,
    anonKey,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = page();
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublic(pathname)) {
    // A fetch/XHR wants a status it can branch on, not an HTML login page.
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    // A server action that follows a plain redirect gets the login page's HTML, resolves to undefined and
    // crashes the form that awaited it. Next's own action-redirect header makes the client navigate instead.
    if (request.headers.has('next-action')) {
      return new NextResponse(null, {
        status: 200,
        headers: { 'x-action-redirect': `${loginUrlFor(pathname, search)};replace`, 'Cache-Control': 'no-store' },
      });
    }
    return NextResponse.redirect(new URL(loginUrlFor(pathname, search), request.url));
  }

  const sessionlessApi = pathname.startsWith('/api/') && isPublic(pathname);

  // A refusal or redirect made below replaces the response built above, and must still carry any
  // session cookies refreshed during this request: dropping them would leave the browser holding a
  // refresh token that has already been used, and the person would be signed out a little later.
  const withSession = <T extends NextResponse>(out: T): T => {
    for (const cookie of response.cookies.getAll()) out.cookies.set(cookie);
    return out;
  };

  // Two-step sign-in: a session that has an authenticator set up, or is required to have one, and
  // has not typed a code yet goes nowhere but the screen that asks for it. The database answers
  // such a session as it would a stranger (20270109010000_audit_sign_in_hardening.sql); this keeps
  // the pages, server actions and API routes in step with that.
  let secondStepOwed = false;
  if (user) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const step = pendingStep(tokenClaims(session?.access_token), user.factors);
    const target = stepPath(step);
    secondStepOwed = target !== null;
    if (target && !TWO_STEP_PATHS.has(pathname) && !sessionlessApi) {
      if (pathname.startsWith('/api/')) {
        return withSession(
          NextResponse.json(
            { error: 'Finish signing in first: type the code from your authenticator app.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
          ),
        );
      }
      if (request.headers.has('next-action')) {
        return withSession(
          new NextResponse(null, {
            status: 200,
            headers: { 'x-action-redirect': `${target};replace`, 'Cache-Control': 'no-store' },
          }),
        );
      }
      const url = new URL(target, request.url);
      const back = safeRedirectTo(`${pathname}${search}`, '');
      if (back && back !== '/') url.searchParams.set('redirectTo', back);
      return withSession(NextResponse.redirect(url));
    }
  }

  // An account given a temporary password by an Owner/Principal (or after a
  // reset) must choose its own before going anywhere else. That covers pages,
  // server actions and API routes alike; the only things left open are the
  // screen that changes the password, signing out, and the API routes that
  // never use a session in the first place (the uptime check, provider
  // webhooks and the like answer the same with or without one). The database gives the
  // same answer on its own: while the flag is set, app.auth_tenant_id() is
  // null and app.auth_role() is 'none' (20270108010000_audit_security_guard.sql).
  // A temporary password is changed after the second step, not before: the sign-in service does not
  // let a half-signed-in session change it.
  if (!secondStepOwed && user?.app_metadata?.must_change_password === true && !PASSWORD_CHANGE_PATHS.has(pathname) && !sessionlessApi) {
    if (pathname.startsWith('/api/')) {
      return withSession(
        NextResponse.json(
          { error: 'Choose your own password before doing anything else.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }
    if (request.headers.has('next-action')) {
      return withSession(
        new NextResponse(null, {
          status: 200,
          headers: { 'x-action-redirect': '/change-password;replace', 'Cache-Control': 'no-store' },
        }),
      );
    }
    return withSession(NextResponse.redirect(new URL('/change-password', request.url)));
  }

  // Back-button protection. Without this, bfcache/history serves the last
  // authenticated render of a protected page after sign-out — the session is
  // gone, but the screenshot of the app is still there, including whatever
  // student or fee data was on it. `no-store` forces a real request, which
  // then hits the redirect above.
  if (!isPublic(pathname)) {
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    response.headers.set('Pragma', 'no-cache');
  }

  return response;
}

// Everything goes through the gate except the files the app itself ships: its compiled code and
// its icons. The list used to end with "any path that ends in .png, .jpg, .svg…", which let a
// request for /anything/at/all.png walk past the gate altogether: no session check, no second
// step, no "change your password first". Named files only.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$|icons/).*)'],
};
