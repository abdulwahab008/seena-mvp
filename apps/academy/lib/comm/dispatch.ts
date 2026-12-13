import type { DigestTransport, SendResult } from '@/lib/digests/transport';

export type OutboxMessage = {
  id: string;
  tenant_id: string;
  channel: 'sms' | 'whatsapp' | 'email' | 'push';
  recipient_phone: string | null;
  recipient_email: string | null;
  subject: string | null;
  body: string;
  attempts: number;
};

export type Resolved = { transport: DigestTransport; providerId: string | null } | null;

export type DispatchDeps = {
  claim: (limit: number) => Promise<OutboxMessage[]>;
  /** The school's transport for a channel, or null when none is set up. `attempts` on a claimed message counts tries on its current channel. */
  transportFor: (tenantId: string, channel: OutboxMessage['channel']) => Promise<Resolved>;
  record: (messageId: string, providerId: string | null, result: SendResult | { ok: false; transient: false; errorCode: string; errorText: string }) => Promise<void>;
  /** Put a transiently failed message back in the queue for a later try. */
  requeue: (messageId: string, delayMinutes: number) => Promise<void>;
  /**
   * The send has failed for good on its channel. Asks the database to move the message to the
   * next channel of the school's backup chain, out of the channels this school can send on.
   * True when the message is back in the queue on another channel.
   */
  fallBack?: (messageId: string, available: OutboxMessage['channel'][]) => Promise<boolean>;
};

const CHANNELS: OutboxMessage['channel'][] = ['sms', 'whatsapp', 'email', 'push'];

export const MAX_ATTEMPTS = 3;

/** A provider that has not answered in this long is treated as a failed, retryable send. */
export const SEND_TIMEOUT_MS = 10_000;

// One slow gateway must not hold the rest of the batch: without a limit, every message claimed
// after it stays "claimed" until the whole request is killed.
async function sendWithTimeout(transport: DigestTransport, message: Parameters<DigestTransport['send']>[0], timeoutMs: number): Promise<SendResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<SendResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, transient: true, errorCode: 'SEND_TIMEOUT', errorText: `The provider did not answer within ${Math.round(timeoutMs / 1000)} seconds` }),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([
      transport.send(message).catch(
        (e: unknown): SendResult => ({ ok: false, transient: true, errorCode: 'SEND_ERROR', errorText: e instanceof Error ? e.message : 'send failed' }),
      ),
      timedOut,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Claims a batch from the outbox and sends each message. The database decides
// what is due and to whom (scheduling, quiet hours, opt-outs, fallback chains);
// this only carries it to the provider and records what the provider said.
export async function dispatchOutbox(deps: DispatchDeps, limit = 100, sendTimeoutMs = SEND_TIMEOUT_MS) {
  const messages = await deps.claim(limit);
  const summary = { claimed: messages.length, sent: 0, failed: 0, retrying: 0, noProvider: 0, fellBack: 0 };
  const cache = new Map<string, Resolved>();
  const resolve = async (tenantId: string, channel: OutboxMessage['channel']): Promise<Resolved> => {
    const key = `${tenantId}:${channel}`;
    if (!cache.has(key)) cache.set(key, await deps.transportFor(tenantId, channel));
    return cache.get(key)!;
  };
  // A send that has failed for good goes to the school's next backup channel, if it has one it
  // can send on (audit COMM-03). The database picks the channel; this only says which exist.
  const fallBack = async (m: OutboxMessage): Promise<boolean> => {
    if (!deps.fallBack) return false;
    const available: OutboxMessage['channel'][] = [];
    for (const channel of CHANNELS) {
      if (channel !== m.channel && (await resolve(m.tenant_id, channel))) available.push(channel);
    }
    if (available.length === 0) return false;
    const moved = await deps.fallBack(m.id, available);
    if (moved) summary.fellBack++;
    return moved;
  };

  for (const m of messages) {
    const resolved = await resolve(m.tenant_id, m.channel);
    if (!resolved) {
      await deps.record(m.id, null, { ok: false, transient: false, errorCode: 'NO_PROVIDER', errorText: `No ${m.channel} provider is set up for this school` });
      summary.noProvider++;
      await fallBack(m);
      continue;
    }
    const result = await sendWithTimeout(
      resolved.transport,
      {
        deliveryId: m.id,
        channel: m.channel === 'push' ? 'sms' : m.channel,
        languageCode: 'en',
        toMsisdn: m.recipient_phone,
        toEmail: m.recipient_email,
        title: m.subject ?? '',
        body: m.body,
        variables: [],
        templateName: null,
      },
      sendTimeoutMs,
    );
    await deps.record(m.id, resolved.providerId, result);
    if (result.ok) summary.sent++;
    else if (result.transient && m.attempts + 1 < MAX_ATTEMPTS) {
      await deps.requeue(m.id, 5 * (m.attempts + 1));
      summary.retrying++;
    } else if (!(await fallBack(m))) summary.failed++;
  }
  return summary;
}

export type DrainSummary = Awaited<ReturnType<typeof dispatchOutbox>> & {
  batches: number;
  /** False when the time budget ran out with messages still waiting; the next run continues. */
  drained: boolean;
};

// Keeps claiming and sending batches until the queue is empty or the time budget is used. One
// call used to send one batch of 100 for all schools together, so a 1,000-parent broadcast
// needed ten calls. Batches are kept small so that a run that is cut off strands few claims
// (release_stale_message_claims() puts those back).
export async function drainOutbox(
  deps: DispatchDeps,
  opts: { batchSize?: number; budgetMs?: number; sendTimeoutMs?: number; now?: () => number } = {},
): Promise<DrainSummary> {
  const batchSize = opts.batchSize ?? 50;
  const budgetMs = opts.budgetMs ?? 90_000;
  const now = opts.now ?? Date.now;
  const started = now();
  const total: DrainSummary = { claimed: 0, sent: 0, failed: 0, retrying: 0, noProvider: 0, fellBack: 0, batches: 0, drained: false };

  for (;;) {
    const batch = await dispatchOutbox(deps, batchSize, opts.sendTimeoutMs ?? SEND_TIMEOUT_MS);
    total.claimed += batch.claimed;
    total.sent += batch.sent;
    total.failed += batch.failed;
    total.retrying += batch.retrying;
    total.noProvider += batch.noProvider;
    total.fellBack += batch.fellBack;
    if (batch.claimed > 0) total.batches++;
    // A message moved to a backup channel is back in the queue: go round again for it now
    // instead of leaving it for the next run. Each message can move at most once per channel.
    if (batch.claimed < batchSize && batch.fellBack === 0) {
      total.drained = true;
      return total;
    }
    if (now() - started >= budgetMs) return total;
  }
}
