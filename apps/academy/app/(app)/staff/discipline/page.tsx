import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { formatDatePk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { NewDisciplinaryButton } from '../[staffId]/discipline-forms';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { pageOf } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Disciplinary' };

export const dynamic = 'force-dynamic';

const TYPE: Record<string, string> = {
  warning: 'Warning',
  show_cause: 'Show-cause notice',
  inquiry: 'Inquiry',
  suspension: 'Suspension',
  termination: 'Termination',
  reinstatement: 'Reinstated',
};

export default async function DisciplineWorklistPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await frameActor();
  const isHr = actor?.role === 'hr_manager' || actor?.role === 'owner';
  const isPrincipal = actor?.role === 'principal';
  if (!isHr && !isPrincipal) {
    return (
      <>
        <PageHeader title="Disciplinary" />
        <p className="text-sm text-muted-foreground">Disciplinary matters are handled by the principal, HR and the owner.</p>
      </>
    );
  }
  const supabase = await supabaseServer();
  const [{ data: staff }, { data: records }, overdueRes, { data: suspensions }] = await Promise.all([
    supabase.from('staff').select('id, full_name, employee_code').eq('employment_status', 'active').order('full_name'),
    // HR and the owner read every entry; a principal reads the ones they issued. In full: an entry
    // drops out of the open list once a later one replaces it, so the list is chosen after reading.
    allRows((from, to) => supabase.from('staff_disciplinary').select('id, staff_id, action_type, issued_on, response_due_on, outcome, supersedes_id, staff:staff_id(full_name)').order('issued_on', { ascending: false }).order('id').range(from, to)),
    isHr ? supabase.rpc('list_overdue_showcause') : Promise.resolve({ data: [] }),
    isHr ? allRows((from, to) => supabase.from('staff_suspension').select('id, staff_id, from_date, to_date, disciplinary_id, staff:staff_id(full_name)').order('from_date', { ascending: false }).order('id').range(from, to)) : Promise.resolve({ data: [] }),
  ]);
  const superseded = new Set(records.map((r) => r.supersedes_id).filter(Boolean));
  const { rows: open, window } = pageOf(
    records.filter((r) => !superseded.has(r.id) && r.action_type !== 'reinstatement'),
    sp.page,
  );
  const overdue = overdueRes.data ?? [];
  const inForce = (suspensions ?? []).filter((s) => !superseded.has(s.disciplinary_id));

  return (
    <>
      <PageHeader
        title="Disciplinary"
        description="Warnings, show-cause notices, inquiries and suspensions. Entries are permanent: to conclude a matter, open it and record the reply and outcome."
        actions={<NewDisciplinaryButton staff={(staff ?? []).map((s) => ({ id: s.id, name: `${s.full_name} (${s.employee_code})` }))} canTerminate={isHr} />}
      />

      <ol className="mb-6 grid gap-2 text-sm sm:grid-cols-3">
        {['Record the matter: warning, show-cause, inquiry or suspension', 'The person replies by the due date; record their reply', 'Record the outcome, or reinstate after a suspension'].map((t, i) => (
          <li key={t} className="rounded-lg border bg-card p-3">
            <span className="mb-1 flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
            {t}
          </li>
        ))}
      </ol>

      <div className="space-y-6">
        {isHr && (
          <section className="rounded-lg border bg-card">
            <h2 className="border-b px-5 py-3 font-semibold">Replies overdue</h2>
            {overdue.length === 0 ? (
              <p className="px-5 py-5 text-sm text-muted-foreground" data-testid="overdue-list">
                No show-cause notice is waiting for a reply.
              </p>
            ) : (
              <ul className="divide-y" data-testid="overdue-list">
                {overdue.map((o) => (
                  <li key={o.disciplinary_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm" data-testid="overdue-row">
                    <span>
                      <Link href={`/staff/${o.staff_id}`} className="font-medium hover:underline">
                        {o.staff_name}
                      </Link>{' '}
                      <span className="text-xs text-muted-foreground">
                        {o.employee_code} · reply was due {formatDatePk(o.response_due_on)}
                      </span>
                    </span>
                    <Badge variant="destructive">{o.days_overdue === 0 ? 'Due today' : `${o.days_overdue} days late`}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {isHr && inForce.length > 0 && (
          <section className="rounded-lg border bg-card">
            <h2 className="border-b px-5 py-3 font-semibold">Suspended now</h2>
            <ul className="divide-y">
              {inForce.map((s) => (
                <li key={s.id} className="px-5 py-3 text-sm">
                  <Link href={`/staff/${s.staff_id}`} className="font-medium hover:underline">
                    {one(s.staff)?.full_name}
                  </Link>{' '}
                  <span className="text-muted-foreground">
                    {formatDatePk(s.from_date)} – {formatDatePk(s.to_date)}. Their periods appear under Substitutions.
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-lg border bg-card">
          <h2 className="border-b px-5 py-3 font-semibold">{isHr ? 'Open matters' : 'Matters you raised'}</h2>
          {open.length === 0 ? (
            <p className="px-5 py-5 text-sm text-muted-foreground">Nothing recorded.</p>
          ) : (
            <Table data-testid="disciplinary-matters">
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Matter</TableHead>
                  <TableHead>Raised</TableHead>
                  <TableHead>Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {open.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link href={`/staff/${r.staff_id}`} className="font-medium hover:underline">
                        {one(r.staff)?.full_name ?? 'Staff member'}
                      </Link>
                    </TableCell>
                    <TableCell>{TYPE[r.action_type] ?? r.action_type}</TableCell>
                    <TableCell className="text-muted-foreground">{formatDatePk(r.issued_on)}</TableCell>
                    <TableCell className="text-muted-foreground">{r.outcome ?? (r.response_due_on ? `Reply due ${formatDatePk(r.response_due_on)}` : 'Open')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      </div>
      <Pager window={window} what="matters" hrefFor={(p) => listHref('/staff/discipline', sp, { page: p > 1 ? String(p) : undefined })} />
    </>
  );
}
