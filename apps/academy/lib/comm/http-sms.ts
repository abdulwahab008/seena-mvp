import type { DigestMessage, DigestTransport, SendResult } from '@/lib/digests/transport';
import { addressProblem } from '@/lib/net/public-address';
import { AddressRefused, publicFetch, type OutboundFetch } from '@/lib/net/public-request';

/**
 * A generic HTTP SMS gateway. Pakistani branded-SMS providers almost all take
 * the same four things (API key, sender mask, number, text) as query or form
 * parameters on one URL and differ only in the parameter names, so the school
 * enters those names instead of us writing an adapter per company.
 */
export type HttpSmsConfig = {
  url: string;
  method: 'GET' | 'POST';
  keyParam: string;
  senderParam: string;
  toParam: string;
  textParam: string;
  /** Text the gateway puts in a successful reply (e.g. "OK" or "Success"); blank = any 2xx. */
  successMatch?: string;
  /** 92XXXXXXXXXX (default) or 03XXXXXXXXX. */
  numberFormat?: 'intl' | 'local';
};

export function formatPkMobile(raw: string, format: 'intl' | 'local' = 'intl'): string | null {
  const digits = raw.replace(/\D/g, '');
  const local = digits.startsWith('92') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  if (!/^3\d{9}$/.test(local)) return null;
  return format === 'local' ? `0${local}` : `92${local}`;
}

/** A gateway that has not answered in this long is given up on; the message is retried later. */
const HTTP_SMS_TIMEOUT_MS = 9_000;

const ID_KEYS = ['message_id', 'messageid', 'msg_id', 'msgid', 'sms_id', 'smsid', 'sid', 'id', 'reference', 'ref'];

/**
 * The gateway's own id for the message, picked out of its reply, or null when the reply has none.
 *
 * A delivery receipt names the message by this id, so what is stored must be the id and nothing
 * else. The whole reply was stored before: for a gateway that answers "OK" to everything, every
 * message carried the reference "OK", and one receipt could have been applied to any of them.
 */
export function messageIdFrom(reply: string, recipient: string): string | null {
  const text = reply.trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      const flat = Object.entries(parsed as Record<string, unknown>);
      const nested = flat.flatMap(([, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : []));
      for (const key of ID_KEYS) {
        const hit = [...flat, ...nested].find(([k, v]) => k.toLowerCase() === key && (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '');
        if (hit) return String(hit[1]).trim().slice(0, 100);
      }
      return null;
    }
  } catch {
    // Not JSON: most gateways answer with a line of text.
  }
  // In a line of text the id is the piece that looks like one: six or more letters and digits with
  // at least one digit, and not the phone number the message went to.
  const number = recipient.replace(/\D/g, '').slice(-10);
  const isTheNumber = (t: string) => number.length === 10 && t.replace(/\D/g, '').endsWith(number);
  const candidates = (text.match(/[A-Za-z0-9][A-Za-z0-9_-]{5,}/g) ?? []).filter((t) => /\d/.test(t) && !isTheNumber(t));
  const last = candidates[candidates.length - 1];
  return last ? last.slice(0, 100) : null;
}

export class HttpSmsTransport implements DigestTransport {
  readonly name = 'http-sms';
  constructor(
    private readonly config: HttpSmsConfig,
    private readonly apiKey: string,
    private readonly senderId: string,
    // The default can only reach a public server (lib/net/public-request.ts). Tests pass a stand-in.
    private readonly fetchImpl: OutboundFetch = publicFetch,
  ) {}

  async send(message: DigestMessage): Promise<SendResult> {
    const to = message.toMsisdn ? formatPkMobile(message.toMsisdn, this.config.numberFormat) : null;
    if (!to) return { ok: false, transient: false, errorCode: 'BAD_NUMBER', errorText: 'Not a Pakistani mobile number' };

    // The address was checked when it was saved; it is checked again here because a saved row can
    // predate the check, and because this is the point where our server would make the request.
    const problem = addressProblem(this.config.url);
    if (problem) return { ok: false, transient: false, errorCode: 'GATEWAY_ADDRESS', errorText: problem };

    const params = new URLSearchParams({
      [this.config.keyParam]: this.apiKey,
      [this.config.senderParam]: this.senderId,
      [this.config.toParam]: to,
      [this.config.textParam]: message.body,
    });
    let res: Response;
    try {
      res =
        this.config.method === 'GET'
          ? await this.fetchImpl(`${this.config.url}${this.config.url.includes('?') ? '&' : '?'}${params}`, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(HTTP_SMS_TIMEOUT_MS) })
          : await this.fetchImpl(this.config.url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: params,
              redirect: 'manual',
              signal: AbortSignal.timeout(HTTP_SMS_TIMEOUT_MS),
            });
    } catch (e) {
      if (e instanceof AddressRefused) {
        return { ok: false, transient: false, errorCode: 'GATEWAY_ADDRESS', errorText: "The gateway address does not lead to a public server. Enter your SMS company's public address." };
      }
      return { ok: false, transient: true, errorCode: null, errorText: e instanceof Error ? e.message : 'network error' };
    }
    // A redirect is not followed: the API key would travel to an address nobody typed in.
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, transient: false, errorCode: 'GATEWAY_REDIRECT', errorText: 'The gateway answered by pointing to another address. Enter the address it finally answers on.' };
    }
    const text = (await res.text().catch(() => '')).slice(0, 500);
    if (!res.ok) return { ok: false, transient: res.status >= 500 || res.status === 429, errorCode: `HTTP_${res.status}`, errorText: text || `Gateway responded with HTTP ${res.status}` };
    if (this.config.successMatch && !text.toLowerCase().includes(this.config.successMatch.toLowerCase())) {
      return { ok: false, transient: false, errorCode: 'GATEWAY_REJECTED', errorText: text || 'The gateway did not confirm the message' };
    }
    // No id in the reply: a reference of our own, which no receipt can match by accident.
    return { ok: true, providerMsgId: messageIdFrom(text, to) ?? `http-${message.deliveryId}` };
  }
}
