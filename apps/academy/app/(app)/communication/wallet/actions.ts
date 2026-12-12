'use server';

import { supabaseServer } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

export async function fetchWalletDashboardData() {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id, app_role')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) throw new Error('Tenant context missing');

  // 1. Fetch wallet
  const { data: wallet } = await supabase
    .from('tenant_comm_wallet')
    .select('*')
    .eq('tenant_id', appUser.tenant_id)
    .maybeSingle();

  // If no wallet exists yet, initialize with 0
  const balancePaisa = wallet?.balance_paisa ? Number(wallet.balance_paisa) : 0;
  if (!wallet) {
    await supabase
      .from('tenant_comm_wallet')
      .insert({ tenant_id: appUser.tenant_id, balance_paisa: 0 });
  }

  // 2. Fetch rate cards
  const { data: rateCards } = await supabase
    .from('provider_rate_card')
    .select('*')
    .order('channel', { ascending: true })
    .order('effective_from', { ascending: false });

  // 3. Fetch recent wallet transactions (the latest 25; the desk says so, <LatestOnly>)
  const { data: txns } = await supabase
    .from('tenant_comm_wallet_txn')
    .select('*')
    .eq('tenant_id', appUser.tenant_id)
    .order('created_at', { ascending: false })
    .limit(25);

  // 4. Fetch recent cost ledger rows
  //    The latest 25, with how many there are in all (the tab's count used to be the 25 read);
  //    the desk says it lists the latest only (<LatestOnly>).
  const { data: ledger, count: ledgerTotal } = await supabase
    .from('comm_cost_ledger')
    .select('*', { count: 'exact' })
    .eq('tenant_id', appUser.tenant_id)
    .order('created_at', { ascending: false })
    .limit(25);

  // 5. Monthly spend
  const { data: monthlySpend } = await supabase
    .from('v_monthly_comm_spend')
    .select('*')
    .eq('tenant_id', appUser.tenant_id);

  return {
    balancePaisa,
    currency: wallet?.currency || 'PKR',
    rateCards: rateCards || [],
    // The ledger and the monthly totals are views, whose columns the database reports as optional.
    transactions: (txns ?? []).map((t) => ({ id: t.id, txn_type: t.txn_type, amount_paisa: Number(t.amount_paisa), balance_after_paisa: Number(t.balance_after_paisa), reference: t.reference ?? '', created_at: t.created_at })),
    ledger: (ledger ?? []).flatMap((l) =>
      l.id ? [{ id: l.id, channel: l.channel ?? '', units: Number(l.units ?? 0), cost_paisa: Number(l.cost_paisa ?? 0), conversation_id: l.conversation_id, status: l.status ?? '', created_at: l.created_at ?? '' }] : [],
    ),
    ledgerTotal: ledgerTotal ?? (ledger ?? []).length,
    monthlySpend: (monthlySpend ?? []).map((m) => ({ billing_month: m.billing_month ?? '', channel: m.channel ?? '', total_units: Number(m.total_units ?? 0), total_spend_pkr: Number(m.total_spend_pkr ?? 0) })),
    role: appUser.app_role,
  };
}

export async function topUpWalletAction(amountPkr: number, reference: string = 'Manual Top-up') {
  const supabase = await supabaseServer();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: 'Not authenticated' };

  const { data: appUser } = await supabase
    .from('app_user')
    .select('tenant_id')
    .eq('user_id', user.id)
    .single();

  if (!appUser?.tenant_id) return { success: false, error: 'Tenant context missing' };

  const paisa = Math.round(amountPkr * 100);
  if (!Number.isSafeInteger(paisa) || paisa <= 0) return { success: false, error: 'Top-up amount must be greater than zero' };

  const { data, error } = await supabase.rpc('top_up_comm_wallet', {
    p_tenant_id: appUser.tenant_id,
    p_paisa: paisa,
    p_reference: reference,
  });

  if (error) {
    if (error.message.includes('FORBIDDEN')) return { success: false, error: 'Only the school owner can add credit to the wallet.' };
    return { success: false, error: error.message };
  }

  revalidatePath('/communication/wallet');
  return { success: true, newBalancePaisa: data };
}

export async function checkCampaignCreditGuardAction(batchId: string) {
  const supabase = await supabaseServer();

  const { data, error } = await supabase.rpc('guard_campaign_dispatch', {
    p_batch_id: batchId,
  });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, result: data };
}
