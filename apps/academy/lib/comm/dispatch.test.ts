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
    expect(summary).toEqual({ claimed: 4, sent: 1, failed: 1, retrying: 1, noProvider: 1 });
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
    expect(summary).toEqual({ claimed: 2, sent: 1, failed: 0, retrying: 1, noProvider: 0 });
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
