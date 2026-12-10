import { randomUUID } from 'node:crypto';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { drainOutbox, type DrainSummary, type OutboxMessage } from '@/lib/comm/dispatch';
import { HttpSmsTransport, type HttpSmsConfig } from '@/lib/comm/http-sms';
import { ResendEmailTransport } from '@/lib/comm/email-transport';
import { emailConfigured } from '@/lib/email/send';
import { DevTransport, isLiveSite } from '@/lib/digests/transport';

export type MessageWorkerSummary = DrainSummary & {
  /** Messages a previous run had claimed and never sent, put back in the queue by this run. */
  reclaimed: number;
};

// The message worker: sends what is queued in the outbox through each school's SMS gateway
// (API key from Vault) or email, batch after batch, until the queue is empty or the time budget
// is used. Called by the scheduler every minute and by the Outbox screen's "send now" button.
// MESSAGE_TRANSPORT=dev sends everything to the dev transport instead, for local work and CI.
// It is refused on the live site: there it would mark every message as sent without sending it.
export async function runMessageWorker(opts: { budgetMs?: number; batchSize?: number } = {}): Promise<MessageWorkerSummary> {
  const db = supabaseServiceRole();
  if (process.env.MESSAGE_TRANSPORT === 'dev' && isLiveSite()) {
    throw new Error('MESSAGE_TRANSPORT=dev is refused on the live site: it marks messages as sent without sending them. Remove the variable.');
  }
  const dev = process.env.MESSAGE_TRANSPORT === 'dev' ? new DevTransport() : null;
  const workerId = randomUUID();

  // First give back what an earlier run claimed and never sent (it timed out or was cut off).
  // A failure here must not stop today's messages from going out.
  const { data: reclaimed, error: reclaimError } = await db.rpc('release_stale_message_claims');
  if (reclaimError) console.error('[message-worker] could not release stale claims:', reclaimError.message);

  const summary = await drainOutbox(
    {
      claim: async (limit) => {
        const { data, error } = await db.rpc('claim_message_batch', { p_worker_id: workerId, p_limit: limit });
        if (error) throw new Error(`claim failed: ${error.message}`);
        const rows = (data ?? []) as Omit<OutboxMessage, 'attempts'>[];
        if (rows.length === 0) return [];
        const { data: attempts } = await db
          .from('message_attempt')
          .select('message_id')
          .in(
            'message_id',
            rows.map((r) => r.id),
          );
        const count = new Map<string, number>();
        for (const a of attempts ?? []) count.set(a.message_id, (count.get(a.message_id) ?? 0) + 1);
        return rows.map((r) => ({ ...r, attempts: count.get(r.id) ?? 0 }));
      },
      transportFor: async (tenantId, channel) => {
        if (dev) return { transport: dev, providerId: null };
        if (channel === 'email') return emailConfigured() ? { transport: new ResendEmailTransport(), providerId: null } : null;
        if (channel !== 'sms') return null;
        const { data } = await db.rpc('sms_gateway_for_dispatch', { p_tenant_id: tenantId }).maybeSingle();
        if (!data) return null;
        return { transport: new HttpSmsTransport(data.config as HttpSmsConfig, data.api_key, data.sender_id ?? ''), providerId: data.provider_id };
      },
      record: async (messageId, providerId, result) => {
        await db.rpc('record_message_attempt', {
          p_message_id: messageId,
          p_provider_id: providerId as string,
          p_status: result.ok ? 'sent' : 'failed',
          p_provider_ref: result.ok ? result.providerMsgId : undefined,
          p_error_code: result.ok ? undefined : (result.errorCode ?? undefined),
          p_error_message: result.ok ? undefined : result.errorText,
        });
      },
      requeue: async (messageId, delayMinutes) => {
        await db
          .from('message')
          .update({ status: 'queued', scheduled_at: new Date(Date.now() + delayMinutes * 60_000).toISOString(), claimed_at: null, claimed_by: null })
          .eq('id', messageId);
      },
    },
    { budgetMs: opts.budgetMs, batchSize: opts.batchSize },
  );

  return { ...summary, reclaimed: typeof reclaimed === 'number' ? reclaimed : 0 };
}
