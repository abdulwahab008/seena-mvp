import { CAPTCHA_ORIGINS, type CaptchaProvider } from '@/lib/auth/captcha';

/**
 * The response headers that tell a browser what a page of this app may do.
 *
 * Two sets. The fixed ones go on every response (next.config.mjs). The content security policy is
 * written per request by the middleware, because it names a one-time value (the nonce) that only
 * this response's own scripts carry: a script injected into the page does not have it and is not run.
 */

/** Sent on every response. */
export const FIXED_SECURITY_HEADERS: { key: string; value: string }[] = [
  // A file is what the server says it is; the browser does not guess.
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Other sites learn which site a link came from, never which page (a page address can hold a name or an id).
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // No other site may show this app inside a frame.
  { key: 'X-Frame-Options', value: 'DENY' },
  // Once seen over https, always https for two years. A browser ignores this on plain http.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // The app uses none of these, so no page (and nothing injected into one) may ask for them.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()' },
];

function origins(supabaseUrl: string | undefined): { http: string; ws: string } | null {
  if (!supabaseUrl) return null;
  try {
    const url = new URL(supabaseUrl);
    return { http: url.origin, ws: `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}` };
  } catch {
    return null;
  }
}

/**
 * The content security policy for one page response.
 *
 * - Scripts: this app's own files and the scripts this response marks with the nonce.
 * - Styles: the app's own, plus inline styles (components set sizes and colours inline).
 * - Images: the app, the file store, and any https address (pictures do not run; a school's logo or a
 *   book cover may live elsewhere), plus the in-memory previews of a file being uploaded.
 * - Connections: the app and the database service (including its live-update socket).
 * - No plugins, no frames in either direction, forms post only to the app.
 * - With the sign-in check switched on (lib/auth/captcha.ts), on the sign-in screens only: its
 *   provider's script, its frame and its calls, and nothing else of theirs. Every other page keeps
 *   frames shut, and no page of this app may be framed.
 */
export function contentSecurityPolicy(nonce: string, opts: { supabaseUrl?: string; development?: boolean; captcha?: CaptchaProvider | null } = {}): string {
  const db = origins(opts.supabaseUrl);
  const captcha = opts.captcha ? CAPTCHA_ORIGINS[opts.captcha] : [];
  const directives: [string, string[]][] = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...captcha, ...(opts.development ? ["'unsafe-eval'"] : [])]],
    ['style-src', ["'self'", "'unsafe-inline'", ...(opts.captcha === 'hcaptcha' ? captcha : [])]],
    ['img-src', ["'self'", 'data:', 'blob:', 'https:', ...(db ? [db.http] : [])]],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...(db ? [db.http, db.ws] : []), ...captcha]],
    ['media-src', ["'self'", 'blob:', ...(db ? [db.http] : [])]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['frame-src', captcha.length ? captcha : ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

/** The request header that carries the one-time value to pages (set in middleware.ts). */
export const NONCE_HEADER = 'x-nonce';

/** A fresh one-time value for one response. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
