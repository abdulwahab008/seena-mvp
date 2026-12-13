'use server';

import { supabaseServer } from '@/lib/supabase/server';
import type { Database } from '@/lib/database.types';
import { revalidatePath } from 'next/cache';
import { allRows } from '@/lib/supabase/all-rows';
import { testToolsMessage, testToolsRefusal } from '@/lib/test-tools';
import { DEFAULT_SENDER_MASK } from '@/lib/brand';

export async function fetchOptOutDashboardData() {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id, app_role')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) throw new Error('Tenant context missing');

  // 1. Fetch active opt-outs
  //    In full: this is the list of numbers the school must not message.
  const { data: optOuts } = await allRows<any>((from, to) =>
    supabase
      .from('comm_opt_out')
      .select('*')
      .eq('tenant_id', appUser.tenant_id)
      .order('opted_out_at', { ascending: false })
      .order('id')
      .range(from, to),
  );

  // 2. Fetch inbound SMS
  //    The latest 50, with how many there are in all for the counts (the desk says it shows the
  //    latest only, <LatestOnly>; its counts used to stop at 50).
  const { data: inbounds, count: inboundTotal } = await supabase
    .from('inbound_sms')
    .select('*', { count: 'exact' })
    .eq('tenant_id', appUser.tenant_id)
    .order('received_at', { ascending: false })
    .order('id')
    .limit(50);

  // 3. Fetch audit log (the latest 50, and the count)
  const { data: audits, count: auditTotal } = await supabase
    .from('comm_opt_out_audit')
    .select('*', { count: 'exact' })
    .eq('tenant_id', appUser.tenant_id)
    .order('created_at', { ascending: false })
    .order('id')
    .limit(50);

  return {
    optOuts: optOuts || [],
    inbounds: inbounds || [],
    audits: audits || [],
    inboundTotal: inboundTotal ?? (inbounds ?? []).length,
    auditTotal: auditTotal ?? (audits ?? []).length,
    role: appUser.app_role,
  };
}

export async function manualOptOutAction(phone: string, channel: string = 'sms', reason: string = 'Staff action') {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Not authenticated' };

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) return { success: false, error: 'Tenant context missing' };

  const { error } = await supabase
    .from('comm_opt_out')
    .upsert({
      tenant_id: appUser.tenant_id,
      recipient_phone: phone.trim(),
      channel: channel as Database['public']['Enums']['comm_channel'],
      reason,
      source: 'staff',
      created_by: user.id,
      opted_out_at: new Date().toISOString(),
    }, { onConflict: 'tenant_id,recipient_phone,channel' });

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/communication/opt-outs');
  return { success: true };
}

export async function resubscribeAction(phone: string, channel: string = 'sms', reason: string = 'Parent portal toggle') {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Not authenticated' };

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) return { success: false, error: 'Tenant context missing' };

  const { data, error } = await supabase.rpc('resubscribe_recipient', {
    p_tenant_id: appUser.tenant_id,
    p_phone: phone.trim(),
    p_channel: channel as Database['public']['Enums']['comm_channel'],
    p_actor_id: user.id,
    p_reason: reason,
  });

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath('/communication/opt-outs');
  return { success: true, result: data };
}

export async function simulateInboundStopAction(phone: string, keyword: string) {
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

  const { data, error } = await supabase
    .from('inbound_sms')
    .insert({
      tenant_id: appUser.tenant_id,
      from_phone: phone.trim(),
      to_mask: DEFAULT_SENDER_MASK,
      body: keyword.trim(),
    })
    .select()
    .single();

  if (error) {
    return { success: false, error: testToolsMessage(error.message) };
  }

  revalidatePath('/communication/opt-outs');
  return { success: true, record: data };
}
