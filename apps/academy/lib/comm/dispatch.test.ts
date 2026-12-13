import { describe, expect, it, vi } from 'vitest';
import { dispatchOutbox, drainOutbox, type OutboxMessage } from './dispatch';

const msg = (id: string, over: Partial<OutboxMessage> = {}): OutboxMessage => ({
  id, tenant_id: 't1', channel: 'sms', recipient_phone: '03001234567', recipient_email: null, subject: null, body: 'hi', attempts: 0, ...over,
});

describe('dispatchOutbox', () => {
  it('sends, retries transient failures, gives up after three tries and flags schools with no provider', async () => {
    const send = vi.fn(async (m: { deliveryId: string }) =>
      m.deliveryId === 'ok' ? { ok: true as const, providerMsgId: 'p1' } : { ok: false as const, transient: true, errorCode: 'HTTP_503', errorText: 'busy' },
    );
    const record = vi.fn(async () => {});
    const requeue = vi.fn(async () => {});
    const transportFor = vi.fn(async (tenant: string) => (tenant === 't1' ? { transport: { name: 'x', send }, providerId: 'prov' } : null));
    const summary = await dispatchOutbox({
      claim: async () => [msg('ok'), msg('busy'), msg('tired', { attempts: 2 }), msg('nogw', { tenant_id: 't2' })],
      transportFor,
      record,
      requeue,
    });
    expect(summary).toEqual({ claimed: 4, sent: 1, failed: 1, retrying: 1, noProvider: 1, fellBack: 0 });
    expect(requeue).toHaveBeenCalledWith('busy', 5);
    expect(transportFor).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledWith('nogw', null, expect.objectContaining({ errorCode: 'NO_PROVIDER' }));
  });
});

describe('a provider that does not answer', () => {
  it('is given up on after the time limit, recorded as a retryable failure, and does not hold the rest of the batch', async () => {
    const send = vi.fn((m: { deliveryId: string }) =>
      m.deliveryId === 'hangs' ? new Promise<never>(() => {}) : Promise.resolve({ ok: true as const, providerMsgId: 'p' }),
    );
    const record = vi.fn(async () => {});
    const requeue = vi.fn(async () => {});
    const summary = await dispatchOutbox(
      { claim: async () => [msg('hangs'), msg('after')], transportFor: async () => ({ transport: { name: 'x', send }, providerId: 'prov' }), record, requeue },
      100,
      20,
    );
    expect(summary).toEqual({ claimed: 2, sent: 1, failed: 0, retrying: 1, noProvider: 0, fellBack: 0 });
    expect(record).toHaveBeenCalledWith('hangs', 'prov', expect.objectContaining({ ok: false, transient: true, errorCode: 'SEND_TIMEOUT' }));
    expect(requeue).toHaveBeenCalledWith('hangs', 5);
    expect(record).toHaveBeenCalledWith('after', 'prov', expect.objectContaining({ ok: true }));
  });

  it('treats a transport that throws as a retryable failure instead of losing the batch', async () => {
    const send = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const record = vi.fn(async () => {});
    const summary = await dispatchOutbox({
      claim: async () => [msg('boom')],
      transportFor: async () => ({ transport: { name: 'x', send }, providerId: null }),
      record,
      requeue: async () => {},
    });
    expect(summary.retrying).toBe(1);
    expect(record).toHaveBeenCalledWith('boom', null, expect.objectContaining({ errorCode: 'SEND_ERROR', errorText: 'socket hang up' }));
  });
});

describe('drainOutbox', () => {
  const deps = (queue: OutboxMessage[]) => ({
    claim: vi.fn(async (limit: number) => queue.splice(0, limit)),
    transportFor: async () => ({ transport: { name: 'x', send: async () => ({ ok: true as const, providerMsgId: 'p' }) }, providerId: null }),
    record: async () => {},
    requeue: async () => {},
  });

  it('keeps claiming batches until the queue is empty', async () => {
    const d = deps(Array.from({ length: 120 }, (_, i) => msg(`m${i}`)));
    const summary = await drainOutbox(d, { batchSize: 50 });
    expect(summary).toMatchObject({ claimed: 120, sent: 120, batches: 3, drained: true });
    expect(d.claim).toHaveBeenCalledTimes(3);
  });

  it('asks once more when the last batch was exactly full, and reports an empty queue as drained', async () => {
    const d = deps(Array.from({ length: 100 }, (_, i) => msg(`m${i}`)));
    const summary = await drainOutbox(d, { batchSize: 50 });
    expect(summary).toMatchObject({ claimed: 100, batches: 2, drained: true });
    expect(d.claim).toHaveBeenCalledTimes(3);
  });

  it('stops when the time budget is used and says more is waiting', async () => {
    const d = deps(Array.from({ length: 500 }, (_, i) => msg(`m${i}`)));
    let clock = 0;
    const summary = await drainOutbox(d, { batchSize: 50, budgetMs: 100, now: () => (clock += 60) });
    expect(summary.drained).toBe(false);
    expect(summary.claimed).toBe(100);
    expect(summary.batches).toBe(2);
  });
});

// Audit COMM-03: a send that fails for good goes to the school's next backup channel.
describe('a send that fails for good', () => {
  const sending = (result: 'ok' | 'refused' | 'busy') => ({
    name: 'x',
    send: vi.fn(async () =>
      result === 'ok'
        ? { ok: true as const, providerMsgId: 'p' }
        : { ok: false as const, transient: result === 'busy', errorCode: result === 'busy' ? 'HTTP_503' : 'INVALID_NUMBER', errorText: result },
    ),
  });

  it('moves a message with no provider for its channel to a channel the school can send on', async () => {
    const fallBack = vi.fn(async () => true);
    const record = vi.fn(async () => {});
    const summary = await dispatchOutbox({
      claim: async () => [msg('slip', { channel: 'whatsapp' })],
      // This school has an SMS gateway and nothing else.
      transportFor: async (_tenant, channel) => (channel === 'sms' ? { transport: sending('ok'), providerId: 'gw' } : null),
      record,
      requeue: async () => {},
      fallBack,
    });
    expect(record).toHaveBeenCalledWith('slip', null, expect.objectContaining({ errorCode: 'NO_PROVIDER' }));
    expect(fallBack).toHaveBeenCalledWith('slip', ['sms']);
    expect(summary).toEqual({ claimed: 1, sent: 0, failed: 0, retrying: 0, noProvider: 1, fellBack: 1 });
  });

  it('moves a refused message, and one that was busy three times, but not one that still has tries left', async () => {
    const fallBack = vi.fn(async (_id: string, _available: OutboxMessage['channel'][]) => true);
    const requeue = vi.fn(async () => {});
    const summary = await dispatchOutbox({
      claim: async () => [msg('refused'), msg('tired', { attempts: 2, tenant_id: 't2' }), msg('fresh', { tenant_id: 't2' })],
      transportFor: async (tenant, channel) => {
        if (channel === 'email') return { transport: sending('ok'), providerId: null };
        if (channel === 'sms') return { transport: sending(tenant === 't1' ? 'refused' : 'busy'), providerId: 'gw' };
        return null;
      },
      record: async () => {},
      requeue,
      fallBack,
    });
    expect(fallBack.mock.calls.map(([id]) => id)).toEqual(['refused', 'tired']);
    expect(requeue).toHaveBeenCalledWith('fresh', 5);
    expect(summary).toEqual({ claimed: 3, sent: 0, failed: 0, retrying: 1, noProvider: 0, fellBack: 2 });
  });

  it('stays failed when the school has no other channel, or the database finds none left', async () => {
    const none = vi.fn(async () => true);
    const onlySms = await dispatchOutbox({
      claim: async () => [msg('refused')],
      transportFor: async (_tenant, channel) => (channel === 'sms' ? { transport: sending('refused'), providerId: 'gw' } : null),
      record: async () => {},
      requeue: async () => {},
      fallBack: none,
    });
    expect(none).not.toHaveBeenCalled();
    expect(onlySms).toMatchObject({ failed: 1, fellBack: 0 });

    const chainUsedUp = await dispatchOutbox({
      claim: async () => [msg('refused')],
      transportFor: async (_tenant, channel) => ({ transport: sending(channel === 'sms' ? 'refused' : 'ok'), providerId: null }),
      record: async () => {},
      requeue: async () => {},
      fallBack: async () => false,
    });
    expect(chainUsedUp).toMatchObject({ failed: 1, fellBack: 0 });
  });

  it('is sent on the backup channel in the same run, not left for the next one', async () => {
    const queue: OutboxMessage[] = [msg('slip', { channel: 'whatsapp' })];
    const sms = sending('ok');
    const summary = await drainOutbox(
      {
        claim: async (limit) => queue.splice(0, limit),
        transportFor: async (_tenant, channel) => (channel === 'sms' ? { transport: sms, providerId: 'gw' } : null),
        record: async () => {},
        requeue: async () => {},
        // What the database does: the message goes back in the queue on the next channel.
        fallBack: async (id) => {
          queue.push(msg(id, { channel: 'sms' }));
          return true;
        },
      },
      { batchSize: 50 },
    );
    expect(sms.send).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ claimed: 2, sent: 1, noProvider: 1, fellBack: 1, failed: 0, drained: true });
  });
});
