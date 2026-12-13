import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { formatDatePk, formatDateTimePk } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { LogComplaintButton } from './ticket-desk';
import { allRows } from '@/lib/supabase/all-rows';
import { frameActor, frameCampuses } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Complaints and queries' };

export const dynamic = 'force-dynamic';

const CATEGORY: Record<string, string> = { fee: 'Fees', transport: 'Transport', teaching: 'Teaching', discipline: 'Discipline', other: 'Other' };
const FILTERS = [
  ['open', 'Waiting'],
  ['mine', 'Assigned to me'],
  ['overdue', 'Overdue'],
  ['done', 'Resolved'],
] as const;

export default async function StaffTicketsPage({ searchParams }: { searchParams: Promise<{ show?: string; page?: string }> }) {
  const sp = await searchParams;
  const show = FILTERS.find(([key]) => key === sp.show)?.[0] ?? 'open';
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const uid = actor?.userId ?? '';

  // Each tab is its own query, so its count is the real total and its rows are paged.
  type Show = (typeof FILTERS)[number][0];
  type Filterable<Q> = { in(column: string, values: readonly string[]): Q; eq(column: string, value: string): Q; not(column: string, operator: string, value: unknown): Q };
  const narrow = <Q extends Filterable<Q>>(q: Q, key: Show): Q =>
    key === 'done'
      ? q.not('status', 'in', '(open,in_progress)')
      : key === 'mine'
        ? q.in('status', ['open', 'in_progress']).eq('assigned_to', uid)
        : key === 'overdue'
          ? q.in('status', ['open', 'in_progress']).not('breached_at', 'is', null)
          : q.in('status', ['open', 'in_progress']);
  const count = (key: Show) => narrow(supabase.from('support_ticket').select('id', { count: 'exact', head: true }), key);
  const columns = 'id, ticket_no, category, status, subject, created_at, sla_due_at, breached_at, assigned_to, student:student_id(name_en, gr_number)';
  const [{ rows, window }, open, mine, overdue, done, { data: campuses }, { data: students }, { data: staff }] = await Promise.all([
    readPage((from, to) => narrow(supabase.from('support_ticket').select(columns, { count: 'exact' }), show).order('created_at', { ascending: false }).order('id').range(from, to), sp.page),
    count('open'),
    count('mine'),
    count('overdue'),
    count('done'),
    frameCampuses('name'),
    // In full, or a school with more than 1,000 students cannot pick the later ones for a ticket.
    allRows((from, to) => supabase.from('student').select('id, name_en, gr_number, campus_id').eq('status', 'active').order('name_en').order('id').range(from, to)),
    supabase.from('app_user').select('user_id, full_name').eq('status', 'active').not('app_role', 'in', '(parent,student)'),
  ]);
  const staffName = new Map((staff ?? []).map((s) => [s.user_id, s.full_name]));
  const isOverdue = (t: (typeof rows)[number]) => (t.status === 'open' || t.status === 'in_progress') && !!t.breached_at;
  const counts = { open: open.count ?? 0, mine: mine.count ?? 0, overdue: overdue.count ?? 0, done: done.count ?? 0 };

  return (
    <>
      <PageHeader
        title="Complaints and queries"
        description="Parents raise these in the parent app; log ones that come by phone or in person here. Each must get a first reply within 48 working hours, or the principal is alerted."
        actions={
          <LogComplaintButton
            campuses={(campuses ?? []).map((c) => ({ id: c.id, name: c.name }))}
            students={(students ?? []).map((s) => ({ id: s.id, name: `${s.name_en} · ${s.gr_number}`, campusId: s.campus_id }))}
          />
        }
      />

      <div className="mb-4 flex flex-wrap gap-1 border-b">
        {FILTERS.map(([key, label]) => (
          <Link
            key={key}
            href={`/staff/tickets?show=${key}`}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
              show === key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
              key === 'overdue' && counts.overdue > 0 && show !== key && 'text-destructive',
            )}
          >
            {label} ({counts[key]})
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table className="min-w-[720px]" data-testid="ticket-list">
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Complaint</TableHead>
                <TableHead>About</TableHead>
                <TableHead>Assigned to</TableHead>
                <TableHead>{show === 'done' ? 'Raised' : 'Reply by'}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => {
                const student = one(t.student);
                return (
                  <TableRow key={t.id} className={cn(isOverdue(t) && 'bg-destructive/5')} data-testid="ticket-row">
                    <TableCell className="font-mono text-xs">
                      <Link href={`/staff/tickets/${t.id}`} className="text-primary hover:underline">
                        {t.ticket_no}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link href={`/staff/tickets/${t.id}`} className="font-medium hover:underline">
                        {t.subject}
                      </Link>
                      {student && <span className="block text-xs text-muted-foreground">{student.name_en} · {student.gr_number}</span>}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{CATEGORY[t.category] ?? t.category}</TableCell>
                    <TableCell className="text-muted-foreground">{t.assigned_to ? staffName.get(t.assigned_to) ?? 'Staff member' : 'No one yet'}</TableCell>
                    <TableCell>
                      {show === 'done' ? (
                        <span className="text-muted-foreground">{formatDatePk(t.created_at.slice(0, 10))}</span>
                      ) : isOverdue(t) ? (
                        <Badge variant="destructive">Overdue</Badge>
                      ) : (
                        <span className="text-muted-foreground">{formatDateTimePk(t.sla_due_at)}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager window={window} what="complaints" hrefFor={(p) => listHref('/staff/tickets', sp, { page: p > 1 ? String(p) : undefined })} />
    </>
  );
}
