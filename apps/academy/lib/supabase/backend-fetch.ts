/**
 * A read that gets no answer is given up on after this long. The database itself stops any
 * signed-in user's statement after 8 seconds, so a read still waiting at 20 is waiting on a
 * connection that is going nowhere, and without a limit the page simply hangs.
 */
export const READ_TIMEOUT_MS = 20_000;

type Kind = 'read' | 'function' | 'other';

function kindOf(method: string, url: string): Kind {
  if (!url.includes('/rest/v1/')) return 'other';
  if (method === 'GET' || method === 'HEAD') return 'read';
  return method === 'POST' && url.includes('/rest/v1/rpc/') ? 'function' : 'other';
}

/**
 * The fetch every server-side client uses.
 *
 * Reads of the database API (GET and HEAD under /rest/v1/) get the time limit above, and one more
 * try when the gateway in front of the database could not pass the request on (502, 504); the
 * client already retries a refused connection and a 503 by itself.
 *
 * While a page is being rendered (`rendering`), a database function that gets a 502 is also tried
 * once more. Most of what a page shows comes from functions, and the gateway does not retry a
 * POST itself, so one dropped connection used to blank a dashboard and would now put up the
 * error screen. A page is rendered again on every reload and prefetch, so anything it calls while
 * rendering already has to be safe to repeat. A 504 is not retried: the function may still be
 * running.
 *
 * Everything else, and every function called from a server action or an API route, is sent once
 * and unchanged: it may have been carried out before the gateway gave up.
 */
export function backendFetch(options: { rendering: boolean }, send: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const kind = kindOf(method, url);

    if (kind === 'other') return send(input, init);

    if (kind === 'function') {
      const response = await send(input, init);
      if (!options.rendering || response.status !== 502) return response;
      await response.arrayBuffer().catch(() => undefined);
      return send(input, init);
    }

    const attempt = async () => {
      const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      try {
        return await send(input, { ...init, signal });
      } catch (error) {
        if (!timeout.aborted) throw error;
        // Named as an abort so that the client reports it at once instead of waiting three more times.
        const gaveUp = new Error(`no answer from the database within ${READ_TIMEOUT_MS / 1000} seconds`);
        gaveUp.name = 'AbortError';
        throw gaveUp;
      }
    };

    const response = await attempt();
    if (response.status !== 502 && response.status !== 504) return response;
    await response.arrayBuffer().catch(() => undefined);
    return attempt();
  };
}
