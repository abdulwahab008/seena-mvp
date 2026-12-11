import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { withCampusLabel } from '@/lib/campus-context';
import { isHrWriter, one } from '@/lib/hr/current-role';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { formatDatePk } from '@/lib/dates';
import { CreateCycleForm } from './appraisal-forms';
import { frameActor } from '@/lib/frame';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';

export const metadata = { title: 'Staff appraisals' };

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = {
  in_progress: 'In progress', released: 'Released', awaiting_acknowledgement: 'Awaiting acknowledgement', final: 'Final',
  draft: 'Draft', published: 'Published', closed: 'Closed',
};
const STATUS_VARIANT: Record<string, 'info' | 'warning' | 'success' | 'outline'> = {
  in_progress: 'info', released: 'warning', awaiting_acknowledgement: 'warning', final: 'success', draft: 'outline', published: 'success', closed: 'outline',
};

export default async function AppraisalsPage() {
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const canManage = isHrWriter(actor?.role);
  const canSeeCycles = canManage || actor?.role === 'principal';

  const [{ data: cycles }, { data: sessions }, { data: rows }] = await Promise.all([
    canSeeCycles ? supabase.from('appraisal_cycle').select('id, name, opens_on, closes_on, status, min_service_days').order('closes_on', { ascending: false }) : Promise.resolve({ data: [] as { id: string; name: string; opens_on: string; closes_on: string; status: string; min_service_days: number }[] }),
    canManage ? supabase.from('academic_session').select('id, name, campus:campus_id(name)').order('name', { ascending: false }) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    supabase.from('appraisal').select('id, status, total_score, rater_id, cycle_id, staff:staff_id(full_name, user_id)').order('created_at', { ascending: false }).limit(300),
  ]);

  const mine = (rows ?? []).filter((r) => one(r.staff)?.user_id === actor?.userId);
  const toRate = (rows ?? []).filter((r) => r.rater_id === actor?.userId && one(r.staff)?.user_id !== actor?.userId);
  const cycleName = new Map((cycles ?? []).map((c) => [c.id, c.name]));

  const list = (r: { id: string; status: string }, label: string, href: string, testId?: string, linkTestId?: string) => (
    <li key={r.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm" data-testid={testId}>
      <Link href={href} className="font-medium hover:underline" data-testid={linkTestId}>
        {label}
      </Link>
      <Badge variant={STATUS_VARIANT[r.status] ?? 'outline'}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
    </li>
  );

  return (
    <>
      <PageHeader title="Staff appraisals" description="A yearly review for each staff member: the principal rates them, they see the result and respond, and HR closes it." />

      {canManage && (
        <ol className="mb-6 grid gap-2 text-sm sm:grid-cols-5">
          {['Create a cycle and choose what to rate', 'Publish it: everyone eligible gets an appraisal', 'The principal rates and releases each one', 'The staff member accepts or responds', 'HR closes it'].map((t, i) => (
            <li key={t} className="rounded-lg border bg-card p-3">
              <span className="mb-1 flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-6">
        {toRate.length > 0 && (
          <section className="rounded-lg border bg-card" data-testid="to-rate">
            <h2 className="border-b px-5 py-3 font-semibold">Appraisals you rate ({toRate.length})</h2>
            <ul className="divide-y">{toRate.map((r) => list(r, one(r.staff)?.full_name ?? 'Staff member', `/staff/appraisals/${r.id}`, 'rate-row'))}</ul>
          </section>
        )}

        {mine.length > 0 && (
          <section className="rounded-lg border bg-card" data-testid="my-appraisals">
            <h2 className="border-b px-5 py-3 font-semibold">My appraisals</h2>
            <ul className="divide-y">{mine.map((r) => list(r, cycleName.get(r.cycle_id) ?? 'Appraisal', `/staff/appraisals/${r.id}`, undefined, 'my-appraisal-link'))}</ul>
          </section>
        )}

        {canSeeCycles && (
          <section className="rounded-lg border bg-card">
            <h2 className="border-b px-5 py-3 font-semibold">Appraisal cycles</h2>
            {(cycles ?? []).length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-muted-foreground" data-testid="cycle-list">
                No cycle yet.{canManage ? ' Create the first one below.' : ''}
              </p>
            ) : (
              <table className="w-full text-sm" data-testid="cycle-list">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-5 py-2 font-medium">Cycle</th>
                    <th scope="col" className="px-3 py-2 font-medium">Open</th>
                    <th scope="col" className="px-3 py-2 font-medium">Appraisals</th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(cycles ?? []).map((c) => {
                    const inCycle = (rows ?? []).filter((r) => r.cycle_id === c.id);
                    const done = inCycle.filter((r) => r.status === 'final').length;
                    return (
                      <tr key={c.id} data-testid="cycle-row">
                        <td className="px-5 py-3 font-medium">
                          {canManage ? (
                            <Link href={`/staff/appraisals/cycles/${c.id}`} className="hover:underline">
                              {c.name}
                            </Link>
                          ) : (
                            c.name
                          )}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">
                          {formatDatePk(c.opens_on)} – {formatDatePk(c.closes_on)}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{c.status === 'draft' ? 'Not published yet' : `${done} of ${inCycle.length} closed`}</td>
                        <td className="px-5 py-3 text-right">
                          <Badge variant={STATUS_VARIANT[c.status] ?? 'outline'}>{STATUS_LABEL[c.status] ?? c.status}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        )}

        {canManage && (sessions ?? []).length > 0 && (
          <section className="rounded-lg border bg-card p-5">
            <h2 className="mb-4 font-semibold">New appraisal cycle</h2>
            <CreateCycleForm sessions={(sessions ?? []).map((s) => ({ id: s.id, name: withCampusLabel(s).name }))} />
          </section>
        )}
      </div>
      <LatestOnlyNote shown={(rows ?? []).length} limit={300} what="appraisals" />
    </>
  );
}
