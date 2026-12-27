import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import type { PageWindow, Sort } from '../list-controls';
import { readPage } from '../supabase/read-page';

/**
 * FR-L11's one read of the voucher desk and the approval queue.
 *
 * Both screens ask the same two questions — which vouchers, and what has
 * been decided about them — so they ask them in one place. v_expense_voucher
 * and v_expense_voucher_approval are both security_invoker, so RLS decides
 * what comes back and neither page re-implements the scope.
 */

type Db = SupabaseClient<Database>;

export type VoucherRow = Database['public']['Views']['v_expense_voucher']['Row'];
export type ApprovalRow = Database['public']['Views']['v_expense_voucher_approval']['Row'];
export type VoucherStatus = Database['public']['Enums']['expense_voucher_status'];

export const VOUCHER_STATUS_LABEL: Record<VoucherStatus, string> = {
  pending_approval: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  paid: 'Paid',
};

export const APPROVER_ROLE_LABEL: Record<string, string> = {
  vice_principal: 'Vice Principal',
  principal: 'Principal',
  owner: 'Owner',
  super_admin: 'Super Admin',
};

// Mirrors app.fn_expense_role_rank(). The database is the authority — this
// only decides what a screen offers, never what it permits.
const ROLE_RANK: Record<string, number> = {
  vice_principal: 1,
  principal: 2,
  owner: 3,
  super_admin: 4,
};

export function approverRank(role: string | null | undefined): number {
  return role ? (ROLE_RANK[role] ?? 0) : 0;
}

export function canDecide(role: string, requiredRole: string | null): boolean {
  if (!['super_admin', 'owner', 'principal', 'vice_principal'].includes(role)) return false;
  return approverRank(role) >= approverRank(requiredRole);
}

export function requiredApproverLabel(requiredRole: string | null): string {
  return requiredRole ? (APPROVER_ROLE_LABEL[requiredRole] ?? requiredRole) : 'Self-approval';
}

/** The orders the voucher desk offers (audit UX-07): `?sort=-date` (newest, the usual), `amount`, `payee`. */
export const VOUCHER_SORT_KEYS = ['date', 'amount', 'payee'] as const;
export type VoucherSortKey = (typeof VOUCHER_SORT_KEYS)[number];
export const DEFAULT_VOUCHER_SORT: Sort<VoucherSortKey> = { key: 'date', dir: 'desc' };
const VOUCHER_SORT_COLUMNS = { date: 'voucher_date', amount: 'amount_paisa', payee: 'payee_name' } as const;

export type VoucherFilters = { campusId: string; status: VoucherStatus | ''; sort?: Sort<VoucherSortKey> };

/**
 * One page of the vouchers (`page` is the `?page=` value) in the order asked for, newest first
 * unless asked otherwise, and the decisions on them.
 */
export async function readVouchers(
  supabase: Db,
  filters: VoucherFilters,
  page?: unknown,
): Promise<{ rows: VoucherRow[]; approvals: ApprovalRow[]; window: PageWindow }> {
  const { rows, window } = await readPage((from, to) => {
    const sort = filters.sort ?? DEFAULT_VOUCHER_SORT;
    let query = supabase.from('v_expense_voucher').select('*', { count: 'exact' });
    if (filters.campusId) query = query.eq('campus_id', filters.campusId);
    if (filters.status) query = query.eq('status', filters.status);
    let ordered = query.order(VOUCHER_SORT_COLUMNS[sort.key], { ascending: sort.dir === 'asc' });
    // The newest first among equals, then the id, so a voucher keeps its place from page to page.
    if (sort.key !== 'date') ordered = ordered.order('voucher_date', { ascending: false });
    return ordered.order('created_at', { ascending: false }).order('id').range(from, to);
  }, page);

  const voucherIds = rows.map((r) => r.id).filter((id): id is string => id !== null);
  if (voucherIds.length === 0) return { rows, approvals: [], window };

  const { data: approvals } = await supabase
    .from('v_expense_voucher_approval')
    .select('*')
    .in('voucher_id', voucherIds)
    .order('decided_at', { ascending: true });

  return { rows, approvals: approvals ?? [], window };
}
