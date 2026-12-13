import { supabaseServer } from '@/lib/supabase/server';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DecideButtons, DisburseForm, ProposeForm } from './settlement-forms';
import { formatPkr } from '@/lib/format-money';

export const metadata = { title: 'Withdrawal settlements' };

const pkr = (paisa: number) => formatPkr(paisa);

const COLUMNS =
  'id, leaving_date, basis, credit_adjustment_paisa, net_refund_paisa, remaining_dues_paisa, requires_owner, status, instrument_ref, created_at, enrolment:enrolment_id(student:student_id(name_en, gr_number))';
/** Settlements someone still has to act on: approve or reject, then pay out. */
const WAITING = ['pending', 'approved'];

export default async function SettlementsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  // Settlements waiting for a decision or a payout are all shown first; finished ones are paged
  // after them (audit UX-07). The latest 50 used to be read, so an old one still waiting dropped off.
  const [{ data: waiting }, { rows: finished, window }] = await Promise.all([
    allRows((from, to) => supabase.from('fee_settlement').select(COLUMNS).in('status', WAITING).order('created_at', { ascending: false }).order('id').range(from, to)),
    readPage(
      (from, to) =>
        supabase.from('fee_settlement').select(COLUMNS, { count: 'exact' }).not('status', 'in', `(${WAITING.join(',')})`).order('created_at', { ascending: false }).order('id').range(from, to),
      sp.page,
    ),
  ]);
  const rows = [...waiting, ...finished];
  // The approvals of the settlements shown, and only theirs (every approval in the school used to be read).
  const { data: approvals } = await allRowsFor(
    rows.map((r) => r.id),
    (ids, from, to) => supabase.from('fee_settlement_approval').select('settlement_id, role, decision').in('settlement_id', ids).order('id').range(from, to),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Withdrawal settlements</h1>
        <p className="text-sm text-muted-foreground">
          Unearned fees are credited back pro-rata, what the family owes is netted, and only the remainder is refunded. The Principal approves; above the owner threshold the Owner approves too; only then can the refund be disbursed.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Propose a settlement</CardTitle>
        </CardHeader>
        <CardContent>
          <ProposeForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Settlements</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3" data-testid="settlement-list">
          {rows.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
          {rows.map((s) => {
            const enrol = Array.isArray(s.enrolment) ? s.enrolment[0] : s.enrolment;
            const student = enrol ? (Array.isArray(enrol.student) ? enrol.student[0] : enrol.student) : null;
            const done = approvals.filter((a) => a.settlement_id === s.id && a.decision === 'approved').map((a) => a.role);
            return (
              <div key={s.id} className="space-y-2 border-b pb-3 text-sm" data-testid="settlement-row">
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    {student?.name_en ?? 'Student'} · GR {student?.gr_number ?? '—'} · leaving {s.leaving_date} ({s.basis.replace('_', ' ')})
                  </span>
                  <Badge variant={s.status === 'disbursed' ? 'success' : s.status === 'rejected' ? 'destructive' : 'outline'}>{s.status}</Badge>
                </div>
                <p className="text-muted-foreground">
                  Credit back {pkr(Number(s.credit_adjustment_paisa))} · refund {pkr(Number(s.net_refund_paisa))}
                  {Number(s.remaining_dues_paisa) > 0 ? ` · still owed ${pkr(Number(s.remaining_dues_paisa))}` : ''} · approvals: {done.join(', ') || 'none'}
                  {s.requires_owner ? ' (owner required)' : ''}
                  {s.instrument_ref ? ` · ref ${s.instrument_ref}` : ''}
                </p>
                {s.status === 'pending' && <DecideButtons settlementId={s.id} />}
                {s.status === 'approved' && <DisburseForm settlementId={s.id} />}
              </div>
            );
          })}
          <Pager window={window} hrefFor={(page) => listHref('/fees/settlements', sp, { page: page > 1 ? String(page) : undefined })} what="finished settlements" />
        </CardContent>
      </Card>
    </div>
  );
}
