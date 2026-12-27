'use server';

import type { Database, Json, Tables } from '@/lib/database.types';
import { supportsOutbox, channelUnavailable } from '@/lib/comm/outbox-channels';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk } from '@/lib/dates';
import type { PageWindow } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export type TriggerEventType =
  | 'attendance_absent'
  | 'fee_challan_overdue'
  | 'result_published'
  | 'admission_status_changed'
  | 'custom';

// Older rules stored JSON as a string. Only objects have named conditions.
function jsonFields(value: Json): Record<string, Json | undefined> {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export type TriggerRuleRow = {
  id: string;
  tenant_id: string;
  campus_id: string | null;
  name: string;
  description: string | null;
  event_type: Tables<'comm_trigger_rule'>['event_type'];
  condition: Record<string, Json | undefined>;
  template_version_id: string | null;
  template_id: string | null;
  channel: string;
  is_enabled: boolean;
  last_evaluated_at: string | null;
  created_at: string;
  updated_at: string;
  fire_count?: number;
};

export type TriggerFireRow = {
  id: string;
  tenant_id: string;
  rule_id: string;
  rule_name?: string;
  event_type?: string;
  entity_id: string;
  fire_key: string;
  status: Tables<'comm_trigger_fire'>['status'];
  enqueued_message_id: string | null;
  skip_reason: string | null;
  metadata: Record<string, Json | undefined>;
  fired_at: string;
  enqueued_at: string | null;
};

export type TriggerRulesStats = {
  totalRules: number;
  enabledRules: number;
  pendingFires: number;
  enqueuedFires: number;
  cancelledFires: number;
};

export type TriggerRulesData = {
  rules: TriggerRuleRow[];
  /** One page of the trigger log, newest first; `firesWindow` says which. */
  fires: TriggerFireRow[];
  firesWindow: PageWindow | null;
  stats: TriggerRulesStats;
  tenantId: string | null;
  campusId: string | null;
};

async function resolveTenantAndCampus() {
  const supabase = await supabaseServer();
  const client = supabase;

  const { data: userData } = await client.auth.getUser();
  const userId = userData?.user?.id;

  let tenantId: string | null = null;
  let campusId: string | null = null;

  if (userId) {
    const { data: appUser } = await client
      .from('app_user')
      .select('tenant_id')
      .eq('user_id', userId)
      .maybeSingle();
    tenantId = appUser?.tenant_id || null;
  }

  const { data: campus } = await client
    .from('campus')
    .select('id, tenant_id')
    .limit(1)
    .maybeSingle();

  if (!tenantId && campus?.tenant_id) {
    tenantId = campus.tenant_id;
  }
  campusId = campus?.id || null;

  return { client, tenantId, campusId };
}

/** `page` is the trigger log's `?page=`; the actions below refresh to its first page. */
export async function getTriggerRulesData(page?: unknown): Promise<TriggerRulesData> {
  const { client, tenantId, campusId } = await resolveTenantAndCampus();

  if (!tenantId) {
    return {
      rules: [],
      fires: [],
      firesWindow: null,
      stats: {
        totalRules: 0,
        enabledRules: 0,
        pendingFires: 0,
        enqueuedFires: 0,
        cancelledFires: 0,
      },
      tenantId: null,
      campusId: null,
    };
  }

  // Ensure default trigger rules are seeded
  await client.rpc('seed_default_trigger_rules', {
    p_tenant_id: tenantId,
    p_campus_id: campusId,
  });

  // 1. Fetch trigger rules
  const { data: rulesRaw } = await client
    .from('comm_trigger_rule')
    .select('*')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: true });

  const rules: TriggerRuleRow[] = (rulesRaw || []).map((r) => ({
    ...r,
    condition: jsonFields(r.condition),
  }));

  // 2. One page of the trigger fires, and how many there are of each status in all.
  const fireCount = (status: string) => client.from('comm_trigger_fire').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('status', status);
  const [{ rows: firesRaw, window: firesWindow }, pending, enqueued, cancelled] = await Promise.all([
    readPage(
      (from, to) =>
        client
          .from('comm_trigger_fire')
          .select('*, comm_trigger_rule(name, event_type)', { count: 'exact' })
          .eq('tenant_id', tenantId)
          .order('fired_at', { ascending: false })
          .order('id')
          .range(from, to),
      page,
    ),
    fireCount('pending'),
    fireCount('enqueued'),
    fireCount('cancelled'),
  ]);

  const fires: TriggerFireRow[] = (firesRaw || []).map((f) => ({
    ...f,
    rule_name: f.comm_trigger_rule?.name || 'Trigger Rule',
    event_type: f.comm_trigger_rule?.event_type || 'custom',
    metadata: jsonFields(f.metadata),
  }));

  // 3. Compute stats
  const totalRules = rules.length;
  const enabledRules = rules.filter((r) => r.is_enabled).length;
  const pendingFires = pending.count ?? 0;
  const enqueuedFires = enqueued.count ?? 0;
  const cancelledFires = cancelled.count ?? 0;

  return {
    rules,
    fires,
    firesWindow,
    stats: {
      totalRules,
      enabledRules,
      pendingFires,
      enqueuedFires,
      cancelledFires,
    },
    tenantId,
    campusId,
  };
}

export async function createTriggerRuleAction(input: {
  name: string;
  description?: string;
  eventType: TriggerEventType;
  condition?: Record<string, Json>;
  channel?: string;
  isEnabled?: boolean;
}): Promise<{ ok: boolean; data?: TriggerRulesData; error?: string }> {
  try {
    if (!supportsOutbox(input.channel || 'sms')) return { ok: false, error: channelUnavailable };
    const { client, tenantId, campusId } = await resolveTenantAndCampus();
    if (!tenantId) {
      return { ok: false, error: 'Tenant context required' };
    }

    if (!input.name?.trim()) {
      return { ok: false, error: 'Rule name is required' };
    }

    const { error } = await client.from('comm_trigger_rule').insert({
      tenant_id: tenantId,
      campus_id: campusId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      event_type: input.eventType,
      condition: input.condition || {},
      channel: input.channel || 'sms',
      is_enabled: input.isEnabled !== false,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/communication/triggers');
    const freshData = await getTriggerRulesData();
    return { ok: true, data: freshData };
  } catch (err) {
    return { ok: false, error: (err instanceof Error && err.message) || 'Failed to create trigger rule' };
  }
}

export async function toggleTriggerRuleAction(
  ruleId: string,
  isEnabled: boolean
): Promise<{ ok: boolean; data?: TriggerRulesData; error?: string }> {
  try {
    const { client, tenantId } = await resolveTenantAndCampus();
    if (!tenantId) {
      return { ok: false, error: 'Tenant context required' };
    }

    const { error } = await client
      .from('comm_trigger_rule')
      .update({ is_enabled: isEnabled, updated_at: new Date().toISOString() })
      .eq('id', ruleId)
      .eq('tenant_id', tenantId);

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/communication/triggers');
    const freshData = await getTriggerRulesData();
    return { ok: true, data: freshData };
  } catch (err) {
    return { ok: false, error: (err instanceof Error && err.message) || 'Failed to toggle rule' };
  }
}

export async function deleteTriggerRuleAction(
  ruleId: string
): Promise<{ ok: boolean; data?: TriggerRulesData; error?: string }> {
  try {
    const { client, tenantId } = await resolveTenantAndCampus();
    if (!tenantId) {
      return { ok: false, error: 'Tenant context required' };
    }

    const { error } = await client
      .from('comm_trigger_rule')
      .delete()
      .eq('id', ruleId)
      .eq('tenant_id', tenantId);

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/communication/triggers');
    const freshData = await getTriggerRulesData();
    return { ok: true, data: freshData };
  } catch (err) {
    return { ok: false, error: (err instanceof Error && err.message) || 'Failed to delete rule' };
  }
}

export async function runDateBasedEvaluationAction(
  runDate?: string
): Promise<{ ok: boolean; data?: TriggerRulesData; results?: Database['public']['Functions']['evaluate_date_based_rules']['Returns']; error?: string }> {
  try {
    const { client, tenantId } = await resolveTenantAndCampus();
    if (!tenantId) {
      return { ok: false, error: 'Tenant context required' };
    }

    const targetDate = runDate || todayPk();
    const { data: results, error } = await client.rpc('evaluate_date_based_rules', {
      p_run_date: targetDate,
      p_tenant_id: tenantId,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/communication/triggers');
    const freshData = await getTriggerRulesData();
    return { ok: true, results: results || [], data: freshData };
  } catch (err) {
    return { ok: false, error: (err instanceof Error && err.message) || 'Date-based evaluation failed' };
  }
}

export async function processPendingFiresAction(): Promise<{
  ok: boolean;
  data?: TriggerRulesData;
  processedCount?: number;
  error?: string;
}> {
  try {
    const { client, tenantId } = await resolveTenantAndCampus();
    if (!tenantId) {
      return { ok: false, error: 'Tenant context required' };
    }

    const { data: processed, error } = await client.rpc('process_pending_trigger_fires', {
      p_tenant_id: tenantId,
      p_limit: 200,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/communication/triggers');
    const freshData = await getTriggerRulesData();
    return { ok: true, processedCount: (processed || []).length, data: freshData };
  } catch (err) {
    return { ok: false, error: (err instanceof Error && err.message) || 'Process pending fires failed' };
  }
}
