'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/lib/database.types';
import { runMessageWorker, type MessageWorkerSummary } from '@/lib/comm/worker';
import { checkRecipient } from '@/lib/comm/outbox-channels';
import { outboxSettings } from '@/lib/comm/outbox-settings';
import { OUTBOX_ROLES } from '@/lib/comm/outbox-roles';
import { DEFAULT_SENDER_MASK } from '@/lib/brand';

export type OutboxMessageRow = {
  id: string;
  tenant_id: string;
  campus_id: string;
  batch_id: string | null;
  recipient_type: 'parent' | 'guardian' | 'student' | 'staff' | 'custom';
  recipient_id: string | null;
  recipient_phone: string | null;
  recipient_email: string | null;
  channel: 'sms' | 'whatsapp' | 'email' | 'push';
  sender_id: string | null;
  subject: string | null;
  body: string;
  status: 'queued' | 'claimed' | 'sending' | 'delivered' | 'failed' | 'cancelled' | 'unknown';
  scheduled_at: string;
  claimed_at: string | null;
  claimed_by: string | null;
  idempotency_key: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  attempts?: MessageAttemptRow[];
};

export type MessageAttemptRow = {
  id: string;
  message_id: string;
  attempt_number: number;
  provider_id: string | null;
  provider_ref: string | null;
  status: 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown' | 'timeout';
  error_code: string | null;
  error_message: string | null;
  raw_response: Record<string, unknown> | null;
  dispatched_at: string;
  completed_at: string | null;
  created_at: string;
};

export type OutboxStats = {
  queued: number;
  claimed: number;
  sending: number;
  delivered: number;
  failed: number;
  unknown: number;
  total: number;
};

const OUTBOX_STAT_STATUSES = ['queued', 'claimed', 'sending', 'delivered', 'failed', 'unknown'] as const;

export async function getOutboxMessages(params: {
  campusId?: string | null;
  status?: string | null;
  channel?: string | null;
  limit?: number;
}): Promise<OutboxMessageRow[]> {
  const supabase = await supabaseServer();
  let query = supabase
    .from('message')
    .select(`
      *,
      attempts:message_attempt(*)
    `)
    .order('created_at', { ascending: false })
    .limit(params.limit || 50);

  if (params.campusId) {
    query = query.eq('campus_id', params.campusId);
  }
  if (params.status && params.status !== 'all') {
    query = query.eq('status', params.status as Database['public']['Enums']['message_status']);
  }
  if (params.channel && params.channel !== 'all') {
    query = query.eq('channel', params.channel as Database['public']['Enums']['comm_channel']);
  }

  const { data, error } = await query;
  if (error) {
    console.error('Failed to fetch outbox messages:', error);
    return [];
  }
  return (data || []) as unknown as OutboxMessageRow[];
}

export async function getOutboxStats(campusId?: string | null): Promise<OutboxStats> {
  const supabase = await supabaseServer();
  // Counted by the database, one count for each figure. The rows used to be read and counted here,
  // and the API hands back 1,000 rows at most, so after a school's first 1,000 messages "Total"
  // stayed at 1,000 and the other figures described an arbitrary 1,000 of them.
  const countOf = async (status?: (typeof OUTBOX_STAT_STATUSES)[number]): Promise<number> => {
    let query = supabase.from('message').select('id', { count: 'exact', head: true });
    if (campusId) query = query.eq('campus_id', campusId);
    if (status) query = query.eq('status', status);
    const { count } = await query;
    return count ?? 0;
  };
  const [total, queued, claimed, sending, delivered, failed, unknown] = await Promise.all([countOf(), ...OUTBOX_STAT_STATUSES.map((s) => countOf(s))]);
  return { queued: queued!, claimed: claimed!, sending: sending!, delivered: delivered!, failed: failed!, unknown: unknown!, total: total! };
}

export async function createOutboundMessage(input: {
  campusId: string;
  channel: 'sms' | 'whatsapp' | 'email' | 'push';
  recipientPhone?: string;
  recipientEmail?: string;
  recipientType?: 'parent' | 'guardian' | 'student' | 'staff' | 'custom';
  body: string;
  subject?: string;
  senderId?: string;
  idempotencyKey?: string;
}): Promise<{ success: boolean; error?: string; messageId?: string }> {
  try {
    const supabase = await supabaseServer();
    // The database refuses this for any other role (audit fix COMM-02); asking first gives a
    // sentence instead of a row-security error.
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { success: false, error: 'Please sign in again.' };
    const { data: me } = await supabase.from('app_user').select('app_role, status').eq('user_id', user.id).maybeSingle();
    if (!me || me.status !== 'active' || !OUTBOX_ROLES.includes(me.app_role)) {
      return { success: false, error: 'Your role cannot send from the Outbox.' };
    }
    const { data: campus } = await supabase
      .from('campus')
      .select('tenant_id')
      .eq('id', input.campusId)
      .single();

    const tenantId = campus?.tenant_id;
    if (!tenantId) {
      return { success: false, error: 'Could not determine tenant for selected campus' };
    }

    const problem = checkRecipient(input.channel, input.recipientPhone, input.recipientEmail);
    if (problem) return { success: false, error: problem };
    if (!input.body.trim()) return { success: false, error: 'Enter your message.' };
    const available = await outboxSettings(tenantId);
    if (!(input.channel === 'email' ? available.email : available.sms)) {
      return { success: false, error: 'Connect this channel before queuing a message.' };
    }

    const { data, error } = await supabase
      .from('message')
      .insert({
        tenant_id: tenantId,
        campus_id: input.campusId,
        channel: input.channel,
        recipient_phone: input.channel === 'sms' ? input.recipientPhone?.trim() : null,
        recipient_email: input.channel === 'email' ? input.recipientEmail?.trim() : null,
        recipient_type: input.recipientType || 'guardian',
        sender_id: input.senderId || DEFAULT_SENDER_MASK,
        subject: input.subject || null,
        body: input.body,
        idempotency_key: input.idempotencyKey || `manual-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        status: 'queued',
      })
      .select('id')
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath('/communication/outbox');
    return { success: true, messageId: data.id };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// "Send queued messages now" on the Outbox screen. It runs the same worker the scheduler runs
// every minute. (It used to claim 25 messages under the user's own session and send nothing,
// which left them stuck in "claimed".)
export async function sendQueuedMessagesNow(): Promise<{ success: boolean; summary?: MessageWorkerSummary; error?: string }> {
  try {
    const supabase = await supabaseServer();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { success: false, error: 'Please sign in again.' };
    const { data: me } = await supabase.from('app_user').select('app_role, status').eq('user_id', user.id).maybeSingle();
    if (!me || me.status !== 'active' || !OUTBOX_ROLES.includes(me.app_role)) {
      return { success: false, error: 'Your role cannot send from the Outbox.' };
    }

    // A short budget: this runs inside a button press. Whatever is left goes with the next
    // scheduled run, a minute later.
    const summary = await runMessageWorker({ budgetMs: 8_000, batchSize: 25 });
    revalidatePath('/communication/outbox');
    return { success: true, summary };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function resolveUnknownOutboxAttempt(
  attemptId: string,
  status: 'sent' | 'delivered' | 'failed',
  providerRef: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await supabaseServer();
    const { error } = await supabase.rpc('resolve_unknown_attempt', {
      p_attempt_id: attemptId,
      p_resolved_status: status,
      p_provider_ref: providerRef,
      p_raw_response: { resolved_manually: true, timestamp: new Date().toISOString() },
    });

    if (error) {
      return { success: false, error: error.message };
    }

    revalidatePath('/communication/outbox');
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
