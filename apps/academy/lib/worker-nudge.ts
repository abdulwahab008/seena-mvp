import { headers } from 'next/headers';
import { after } from 'next/server';

// Kicks a worker endpoint once for responsiveness; the scheduled caller is the real guarantee, so
// a failed nudge is ignored. The call is made with after(): the user's request does not wait for
// it, but the platform keeps the function alive until it has gone out. A bare un-awaited fetch
// can be dropped the moment the response is sent.
export async function nudgeWorker(path: string): Promise<void> {
  const secret = process.env.EXPORT_WORKER_SECRET;
  const host = (await headers()).get('host');
  if (!secret || !host) return;
  const proto = process.env.NODE_ENV === 'production' ? 'https' : 'http';
  const url = `${proto}://${host}${path}`;
  const send = () =>
    fetch(url, { method: 'POST', headers: { 'x-worker-secret': secret }, signal: AbortSignal.timeout(5_000) })
      .then(() => undefined)
      .catch(() => undefined);
  try {
    after(send);
  } catch {
    // Outside a request scope (a script, a test) there is nothing to keep alive: fire and move on.
    void send();
  }
}
