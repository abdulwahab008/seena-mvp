/**
 * The address this app answers on, for the requests it makes to itself (starting a background
 * worker) and for links it builds back to itself.
 *
 * It used to be read straight from the request: "whatever host name this request says it was sent
 * to". A request can say anything. The worker call carries EXPORT_WORKER_SECRET, the key that
 * opens every route under /api/internal/, so on a host that does not check the Host header a
 * signed-in user could have had that key posted to a server of their choosing.
 *
 * So the request's host name is used only when it is one we already know as ours:
 *   - this machine (localhost), where the request can only come back to us;
 *   - the address in NEXT_PUBLIC_SITE_URL;
 *   - the addresses Vercel gives the deployment (VERCEL_URL and its two siblings).
 * Any other name is ignored and the configured address is used instead. With nothing configured
 * there is no address we can trust, and the answer is null: the caller skips the call, and the
 * scheduler picks the work up on its next run.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

type Known = { host: string; origin: string };

/** "https://school.example/" or "school.example" -> its host (with port) and origin. */
function known(value: string | undefined, defaultProtocol: string): Known | null {
  const text = value?.trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `${defaultProtocol}://${text}`);
    return { host: url.host.toLowerCase(), origin: url.origin };
  } catch {
    return null;
  }
}

export function ownOrigin(requestHost: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const protocol = env.NODE_ENV === 'production' ? 'https' : 'http';
  const ours = [
    known(env.NEXT_PUBLIC_SITE_URL, protocol),
    known(env.VERCEL_PROJECT_PRODUCTION_URL, 'https'),
    known(env.VERCEL_BRANCH_URL, 'https'),
    known(env.VERCEL_URL, 'https'),
  ].filter((k): k is Known => k !== null);

  const host = requestHost?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:]+\](:\d{1,5})?$/.test(host)) {
    if (LOOPBACK.has(host.replace(/:\d+$/, ''))) return `${protocol}://${host}`;
    const match = ours.find((k) => k.host === host);
    if (match) return match.origin;
  }
  return ours[0]?.origin ?? null;
}
