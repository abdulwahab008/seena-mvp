import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CreateAccountForm, CustodianForm, DecideButtons, PayForm, ReplenishForm } from './petty-forms';
import { formatPkr } from '@/lib/format-money';
import { frameCampuses } from '@/lib/frame';
import { LatestOnly } from '@/components/ui/list-controls';

export const metadata = { title: 'Petty cash' };

const pkr = (paisa: number) => formatPkr(paisa);

export default async function PettyCashPage() {
  const supabase = await supabaseServer();
  const [accountRes, campusRes, headRes, staffRes, reconRes] = await Promise.all([
    supabase.from('petty_cash_account').select('id, campus_id, float_paisa, txn_cap_paisa, custodian_user_id, current_balance_paisa'),
    frameCampuses('name'),
    supabase.from('expense_head').select('id, name_en').eq('is_active', true).order('name_en'),
    // Staff only: parents have accounts too, and were listed here as possible custodians.
    supabase.from('app_user').select('user_id, full_name, app_role').not('app_role', 'in', '(parent,student)').order('full_name'),
    // Every count still waiting for sign-off (one per tin at most). The latest 40 counts of the whole
    // school used to be read, so a tin's waiting count could be missed and its pay form shown.
    supabase.from('petty_cash_reconciliation').select('id, account_id, system_balance_paisa, counted_paisa, variance_paisa, explanation, status, requested_at').eq('status', 'pending'),
  ]);
  const accounts = accountRes.data ?? [];
  // The latest payments of each tin, read per tin: the latest 60 of the whole school used to be
  // shared out, so a quiet campus showed none of its own.
  const txnsByAccount = new Map(
    await Promise.all(
      accounts.map(
        async (a) =>
          [
            a.id,
            (
              await supabase
                .from('petty_cash_txn')
                .select('id, account_id, direction, amount_paisa, narrative, balance_after_paisa, created_at')
                .eq('account_id', a.id)
                .order('created_at', { ascending: false })
                .order('id')
                .limit(10)
            ).data ?? [],
          ] as const,
      ),
    ),
  );
  const campuses = campusRes.data ?? [];
  const staff = (staffRes.data ?? []).map((s) => ({ id: s.user_id, label: `${s.full_name} (${s.app_role})` }));
  const heads = (headRes.data ?? []).map((h) => ({ id: h.id, label: h.name_en }));
  const staffName = new Map(staff.map((s) => [s.id, s.label]));
  const campusName = new Map(campuses.map((c) => [c.id, c.name]));
  const withoutAccount = campuses.filter((c) => !accounts.some((a) => a.campus_id === c.id));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Petty cash</h1>
        <p className="text-sm text-muted-foreground">
          A fixed float per campus. Payments cannot exceed the balance or the per-payment cap; the tin is topped up only after a count the Principal signs off, and it always returns to exactly the float.
        </p>
      </div>

      {accounts.map((a) => {
        const txns = txnsByAccount.get(a.id) ?? [];
        const pending = (reconRes.data ?? []).find((r) => r.account_id === a.id);
        return (
          <Card key={a.id} data-testid="petty-account">
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>{campusName.get(a.campus_id) ?? 'Campus'}</span>
                <span data-testid="petty-balance">{pkr(Number(a.current_balance_paisa))}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p className="text-muted-foreground">
                Float {pkr(Number(a.float_paisa))} · cap per payment {pkr(Number(a.txn_cap_paisa))} · custodian {staffName.get(a.custodian_user_id) ?? '—'}
              </p>
              {pending ? (
                <div className="space-y-2 rounded-md border p-3" data-testid="petty-pending">
                  <p>
                    Count awaiting sign-off: system {pkr(Number(pending.system_balance_paisa))}, counted {pkr(Number(pending.counted_paisa))}, variance {pkr(Number(pending.variance_paisa))}
                    {pending.explanation ? ` — ${pending.explanation}` : ''}. The tin is frozen until this is decided.
                  </p>
                  <DecideButtons reconciliationId={pending.id} />
                </div>
              ) : (
                <>
                  <PayForm accountId={a.id} heads={heads} />
                  <ReplenishForm accountId={a.id} />
                </>
              )}
              <CustodianForm accountId={a.id} staff={staff} current={a.custodian_user_id} />
              <div className="space-y-1" data-testid="petty-txns">
                {txns.map((t) => (
                  <div key={t.id} className="flex justify-between border-b py-1">
                    <span>
                      <Badge variant={t.direction === 'in' ? 'success' : 'outline'}>{t.direction === 'in' ? 'in' : 'out'}</Badge> {t.narrative ?? ''}
                    </span>
                    <span>
                      {pkr(Number(t.amount_paisa))} → {pkr(Number(t.balance_after_paisa))}
                    </span>
                  </div>
                ))}
                <LatestOnly shown={txns.length} limit={10} what="payments and top-ups" />
              </div>
            </CardContent>
          </Card>
        );
      })}

      {withoutAccount.length > 0 && staff.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Open a petty cash account</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateAccountForm campuses={withoutAccount.map((c) => ({ id: c.id, label: c.name }))} staff={staff} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
