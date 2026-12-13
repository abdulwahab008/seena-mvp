/**
 * The seam between the digest queue (FR-S05/S06, in the database) and whatever
 * actually carries a message to a phone or inbox. The database decides what to
 * send, to whom, when, and what to do on failure; a transport only answers
 * "did the provider accept it, and if not, is it worth retrying?".
 */

export type DigestChannel = 'email' | 'sms' | 'whatsapp';

export type DigestMessage = {
  deliveryId: string;
  channel: DigestChannel;
  languageCode: string;
  toMsisdn: string | null;
  toEmail: string | null;
  title: string;
  /** Plain-text body (email, SMS). */
  body: string;
  /** Ordered template variables (WhatsApp). */
  variables: string[];
  /** Approved template name — WhatsApp only. Set by the database; never invented here. */
  templateName: string | null;
  /** The school the delivery belongs to. SMS goes through the school's own gateway, so it is needed there. */
  tenantId?: string | null;
};

export type SendResult =
  | { ok: true; providerMsgId: string }
  | { ok: false; transient: boolean; errorCode: string | null; errorText: string };

export interface DigestTransport {
  readonly name: string;
  send(message: DigestMessage): Promise<SendResult>;
}

/**
 * Development / test transport: accepts everything and fabricates a provider id.
 * Two switches let tests and demos exercise the failure paths without a provider:
 * a body containing `[[fail-transient]]` fails retryably, `[[fail-permanent]]` does not.
 * It is NOT a stand-in for a real SMS aggregator or the Meta WhatsApp Cloud API, and it is used
 * only when DIGEST_TRANSPORT=dev (or MESSAGE_TRANSPORT=dev for the message worker) asks for it;
 * both are refused on the live site.
 */
export class DevTransport implements DigestTransport {
  readonly name = 'dev';
  async send(message: DigestMessage): Promise<SendResult> {
    if (message.body.includes('[[fail-transient]]')) return { ok: false, transient: true, errorCode: 'DEV_TRANSIENT', errorText: 'Simulated provider timeout' };
    if (message.body.includes('[[fail-permanent]]')) return { ok: false, transient: false, errorCode: 'DEV_PERMANENT', errorText: 'Simulated permanent rejection' };
    return { ok: true, providerMsgId: `dev-${message.channel}-${message.deliveryId.slice(0, 8)}` };
  }
}

/**
 * Stands in for a channel no real provider is set up for. It says so, and the delivery is
 * recorded as failed with that reason; it used to be handed to the dev transport above, which
 * answered "sent" for a digest nobody received.
 */
export class NotConfiguredTransport implements DigestTransport {
  readonly name = 'not-configured';
  async send(message: DigestMessage): Promise<SendResult> {
    const service = message.channel === 'email' ? 'email service' : message.channel === 'sms' ? 'SMS gateway' : 'WhatsApp account';
    return { ok: false, transient: false, errorCode: 'NO_PROVIDER', errorText: `No ${service} is set up, so this was not sent` };
  }
}

/**
 * SMS through the school's own gateway. Each school enters its gateway on the SMS Gateway
 * screen, so the transport is looked up per school (and remembered for the rest of the run).
 */
export class SchoolSmsTransport implements DigestTransport {
  readonly name = 'school-sms';
  private readonly gateways = new Map<string, Promise<DigestTransport | null>>();
  constructor(private readonly gatewayFor: (tenantId: string) => Promise<DigestTransport | null>) {}

  async send(message: DigestMessage): Promise<SendResult> {
    const none: SendResult = { ok: false, transient: false, errorCode: 'NO_PROVIDER', errorText: 'No SMS gateway is set up for this school, so this was not sent' };
    if (!message.tenantId) return none;
    if (!this.gateways.has(message.tenantId)) this.gateways.set(message.tenantId, this.gatewayFor(message.tenantId));
    const gateway = await this.gateways.get(message.tenantId)!;
    return gateway ? gateway.send(message) : none;
  }
}

/** Routes by channel: a dedicated transport per channel, everything else to the fallback. */
export class CompositeTransport implements DigestTransport {
  readonly name = 'composite';
  constructor(
    private readonly byChannel: Partial<Record<DigestChannel, DigestTransport>>,
    private readonly fallback: DigestTransport,
  ) {}
  send(message: DigestMessage): Promise<SendResult> {
    return (this.byChannel[message.channel] ?? this.fallback).send(message);
  }
}

/** True on the live site, where a transport that only pretends must never run. */
export function isLiveSite(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === 'production';
}

/**
 * The transport a digest run uses.
 *
 * Normally each channel goes to its real provider (passed in by the worker, which reads the
 * credentials), and a channel without one fails honestly. DIGEST_TRANSPORT=dev swaps in the
 * development transport for every channel, for local work and tests only: it is refused on the
 * live site, because there it would mark digests as sent without sending them.
 */
export function transportFor(env: Record<string, string | undefined> = process.env, real: Partial<Record<DigestChannel, DigestTransport>> = {}): DigestTransport {
  if (env.DIGEST_TRANSPORT && env.DIGEST_TRANSPORT !== 'dev') {
    throw new Error(`Unknown DIGEST_TRANSPORT "${env.DIGEST_TRANSPORT}": only "dev" is built in; add a provider adapter implementing DigestTransport.`);
  }
  if (env.DIGEST_TRANSPORT === 'dev') {
    if (isLiveSite(env)) throw new Error('DIGEST_TRANSPORT=dev is refused on the live site: it marks digests as sent without sending them. Remove the variable.');
    return new DevTransport();
  }
  return new CompositeTransport(real, new NotConfiguredTransport());
}
