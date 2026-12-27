import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicIp } from './public-address';

/**
 * One request to an address a school typed in, made so that it can only reach the public internet.
 *
 * Checking the name before the request is not enough: a name can answer "public" when it is checked
 * and "private" a moment later when the connection is made. So the check sits inside the connection
 * itself: the address the name resolves to is examined in the same step that hands it to the
 * socket, and if any address the name resolves to is not public, nothing is connected.
 *
 * A redirect is not followed. The answer comes back to the caller, who decides what a redirect
 * means; following it here would let a public server send us to a private one.
 */

export class AddressRefused extends Error {
  readonly code = 'ADDRESS_NOT_PUBLIC';
  constructor(host: string) {
    super(`${host} is not a public address, so nothing was sent to it.`);
    this.name = 'AddressRefused';
  }
}

export type OutboundInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | URLSearchParams;
  signal?: AbortSignal;
  /** Accepted so that the built-in fetch can stand in for this function in a test; redirects are never followed here. */
  redirect?: 'manual';
};

/** The shape callers depend on: the built-in fetch fits it, and so does publicFetch. */
export type OutboundFetch = (url: string, init?: OutboundInit) => Promise<Response>;

/** What a request may reach. Only tests pass anything but the default. */
export type RequestPolicy = { allowAddress: (ip: string) => boolean; allowHttp: boolean };

const STRICT: RequestPolicy = { allowAddress: isPublicIp, allowHttp: false };

/** A gateway that has not answered in this long is given up on. */
const TIMEOUT_MS = 10_000;
/** An SMS gateway answers in a line or two; anything longer is cut here. */
const MAX_ANSWER_BYTES = 64 * 1024;

function guardedLookup(host: string, allow: (ip: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, found) => {
      if (error) return callback(error, '', 0);
      const addresses = found as LookupAddress[];
      if (addresses.length === 0 || addresses.some((a) => !allow(a.address))) {
        return callback(new AddressRefused(host), '', 0);
      }
      if (options.all) return callback(null, addresses);
      const first = addresses[0] as LookupAddress;
      return callback(null, first.address, first.family);
    });
  };
}

export function publicFetch(input: string, init: OutboundInit = {}, policy: RequestPolicy = STRICT): Promise<Response> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      return reject(new Error('not a valid address'));
    }
    const secure = url.protocol === 'https:';
    if (!secure && !(policy.allowHttp && url.protocol === 'http:')) return reject(new Error('only https:// addresses are requested'));

    const host = url.hostname.replace(/^\[|\]$/g, '');
    // A literal IP address is never looked up, so the lookup guard would not see it.
    if (isIP(host) && !policy.allowAddress(host)) return reject(new AddressRefused(host));

    const body = init.body === undefined ? undefined : init.body.toString();
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));

    const request = (secure ? https : http).request(
      url,
      { method: init.method ?? 'GET', headers, lookup: guardedLookup(host, policy.allowAddress), timeout: TIMEOUT_MS, agent: false },
      (answer) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          const status = answer.statusCode ?? 502;
          const bodyless = status === 204 || status === 205 || status === 304;
          const kept: Record<string, string> = {};
          for (const name of ['content-type', 'location']) {
            const value = answer.headers[name];
            if (typeof value === 'string') kept[name] = value;
          }
          resolve(new Response(bodyless ? null : Buffer.concat(chunks).toString('utf8'), { status: status < 200 ? 502 : status, headers: kept }));
        };
        answer.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_ANSWER_BYTES) return void chunks.push(chunk);
          // Enough: keep what fits and stop reading.
          answer.removeAllListeners('data');
          answer.destroy();
          finish();
        });
        answer.on('end', finish);
        answer.on('error', reject);
      },
    );
    request.on('timeout', () => request.destroy(new Error(`no answer after ${TIMEOUT_MS / 1000} seconds`)));
    request.on('error', reject);
    if (init.signal) {
      const abort = () => request.destroy(init.signal?.reason instanceof Error ? init.signal.reason : new Error('the request was cancelled'));
      if (init.signal.aborted) abort();
      else init.signal.addEventListener('abort', abort, { once: true });
    }
    if (body !== undefined) request.write(body);
    request.end();
  });
}
