import { supabaseServer } from '@/lib/supabase/server';
import { activeCampusFirst } from '@/lib/campus-context';
import { DEFAULT_VOUCHER_SORT, readVouchers, VOUCHER_SORT_KEYS, type VoucherStatus } from '@/lib/expenses/voucher-query';
import { VoucherDesk } from './voucher-desk';
import { Pager } from '@/components/ui/list-controls';
import { listHref, parseSort } from '@/lib/list-controls';
import { frameCampuses, frameRole } from '@/lib/frame';

export const metadata = { title: 'Expense vouchers' };

/**
 * FR-L11. The submission desk: raise a voucher with its bill, watch it move,
 * and pay it once whoever the amount requires has signed.
 *
 * The role gate mirrors submit_expense_voucher()'s own — a Class Teacher
 * cannot raise a voucher, and the database says so regardless of what this
 * page renders.
 */
const VOUCHER_ROLES = ['super_admin', 'owner', 'principal', 'vice_principal', 'accountant'];

const STATUSES: VoucherStatus[] = ['pending_approval', 'approved', 'rejected', 'paid'];

type SearchParams = { campus?: string; status?: string; sort?: string; page?: string };

export default async function ExpenseVouchersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role ?? 'none';

  if (!VOUCHER_ROLES.includes(role)) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Expense vouchers</h1>
        <p className="text-sm text-muted-foreground" data-testid="expense-vouchers-forbidden">
          Only an Accountant, Vice Principal, Principal, Owner or Super Admin can raise an expense voucher.
        </p>
      </div>
    );
  }

  const [{ data: campusRows }, { data: headRows }] = await Promise.all([
    frameCampuses(),
    supabase.from('expense_head').select('id, code, name_en, requires_approval').eq('is_active', true).order('code'),
  ]);
  const campuses = campusRows ?? [];

  const filters = {
    campusId: campuses.some((c) => c.id === params.campus) ? params.campus! : '',
    status: (STATUSES as string[]).includes(params.status ?? '') ? (params.status as VoucherStatus) : ('' as const),
    sort: parseSort(params.sort, VOUCHER_SORT_KEYS, DEFAULT_VOUCHER_SORT),
  };

  const { rows, approvals, window } = await readVouchers(supabase, filters, params.page);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Expense vouchers</h1>
        <p className="text-sm text-muted-foreground">
          A voucher above the campus self-approval limit goes to the approver its amount requires and cannot be paid
          until they sign. Two vouchers for the same payee, head and date on the same day are flagged as a possible split and
          both go up for approval.
        </p>
      </div>

      <VoucherDesk
        role={role}
        campuses={await activeCampusFirst(campuses)}
        heads={headRows ?? []}
        filters={filters}
        rows={rows}
        approvals={approvals}
      />
      <Pager window={window} what="vouchers" hrefFor={(p) => listHref('/expenses/vouchers', params, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
