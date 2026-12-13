'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { testToolsMessage, testToolsRefusal } from '@/lib/test-tools';

export async function fetchDeliveryDashboardData() {
  const supabase = await supabaseServer();

  // 1. Fetch current user & tenant
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id, app_role')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) throw new Error('Tenant context missing');

  // 2. Fetch stats
  const { data: stats } = await supabase
    .from('v_campaign_delivery_stats')
    .select('*')
    .eq('tenant_id', appUser.tenant_id);

  // 3. Fetch recent receipts (last 50)
  //    With how many there are in all: the desk's counts used to stop at the 50 read. The desk says
  //    it lists the latest 50 (<LatestOnly>).
  const { data: receipts, count: receiptTotal } = await supabase
    .from('message_receipt')
    .select('id, provider, provider_ref, status, raw, received_at, message_attempt_id', { count: 'exact' })
    .eq('tenant_id', appUser.tenant_id)
    .order('received_at', { ascending: false })
    .order('id')
    .limit(50);

  // 4. Fetch dead letter queue (the latest 50, and the count; <LatestOnly> in the desk)
  const { data: deadLetters, count: deadLetterTotal } = await supabase
    .from('dead_letter_receipt')
    .select('id, provider, provider_ref, payload, reason, received_at, expires_at', { count: 'exact' })
    .eq('tenant_id', appUser.tenant_id)
    .order('received_at', { ascending: false })
    .order('id')
    .limit(50);

  return {
    stats: stats || [],
    receipts: receipts || [],
    deadLetters: deadLetters || [],
    receiptTotal: receiptTotal ?? (receipts ?? []).length,
    deadLetterTotal: deadLetterTotal ?? (deadLetters ?? []).length,
    role: appUser.app_role,
  };
}

export async function runStaleSweeperAction(cutoffHours: number = 24) {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Not authenticated' };

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) return { success: false, error: 'Tenant context missing' };

  const { data, error } = await supabase.rpc('expire_stale_attempts', {
    p_tenant_id: appUser.tenant_id,
    p_cutoff_interval: `${cutoffHours} hours`,
  });

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/communication/receipts');
  revalidatePath('/communication/outbox');
  return {
    success: true,
    expiredCount: data?.[0]?.expired_count || 0,
  };
}

export async function submitSimulatedReceiptAction(provider: string, providerRef: string, status: string) {
  const refused = testToolsRefusal();
  if (refused) return refused;
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Not authenticated' };

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) return { success: false, error: 'Tenant context missing' };

  const { data, error } = await supabase.rpc('apply_receipt', {
    p_provider: provider,
    p_payload: { provider_ref: providerRef, status },
    p_tenant_id: appUser.tenant_id,
  });

  if (error) {
    return { success: false, error: testToolsMessage(error.message) };
  }

  revalidatePath('/communication/receipts');
  revalidatePath('/communication/outbox');
  return { success: true, result: data as { action?: string; new_status?: string; status?: string } | null };
}
