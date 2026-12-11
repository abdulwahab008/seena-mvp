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
import { LatestOnlyNote } from '@/components/ui/latest-only-note';

export const metadata = { title: 'Complaints and queries' };

export const dynamic = 'force-dynamic';

const CATEGORY: Record<string, string> = { fee: 'Fees', transport: 'Transport', teaching: 'Teaching', discipline: 'Discipline', other: 'Other' };
const FILTERS = [
  ['open', 'Waiting'],
  ['mine', 'Assigned to me'],
  ['overdue', 'Overdue'],
  ['done', 'Resolved'],
] as const;

export default async function StaffTicketsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show = 'open' } = await searchParams;
  const actor = await frameActor();
  const supabase = await supabaseServer();

  const [{ data: tickets }, { data: campuses }, { data: students }, { data: staff }] = await Promise.all([
    supabase
      .from('support_ticket')
      .select('id, ticket_no, category, status, subject, created_at, sla_due_at, breached_at, assigned_to, student:student_id(name_en, gr_number)')
      .order('created_at', { ascending: false })
      .limit(300),
    frameCampuses('name'),
    // In full, or a school with more than 1,000 students cannot pick the later ones for a ticket.
    allRows((from, to) => supabase.from('student').select('id, name_en, gr_number, campus_id').eq('status', 'active').order('name_en').order('id').range(from, to)),
    supabase.from('app_user').select('user_id, full_name').eq('status', 'active').not('app_role', 'in', '(parent,student)'),
  ]);
  const staffName = new Map((staff ?? []).map((s) => [s.user_id, s.full_name]));
  const all = tickets ?? [];
  const isOpen = (t: (typeof all)[number]) => t.status === 'open' || t.status === 'in_progress';
  const overdue = (t: (typeof all)[number]) => isOpen(t) && !!t.breached_at;
  const counts = {
    open: all.filter(isOpen).length,
    mine: all.filter((t) => isOpen(t) && t.assigned_to === actor?.userId).length,
    overdue: all.filter(overdue).length,
    done: all.filter((t) => !isOpen(t)).length,
  };
  const rows = all.filter((t) =>
    show === 'mine' ? isOpen(t) && t.assigned_to === actor?.userId : show === 'overdue' ? overdue(t) : show === 'done' ? !isOpen(t) : isOpen(t),
  );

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
          <table className="w-full min-w-[720px] text-sm" data-testid="ticket-list">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-5 py-2.5 font-medium">Number</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Complaint</th>
                <th scope="col" className="px-3 py-2.5 font-medium">About</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Assigned to</th>
                <th scope="col" className="px-5 py-2.5 font-medium">{show === 'done' ? 'Raised' : 'Reply by'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((t) => {
                const student = one(t.student);
                return (
                  <tr key={t.id} className={cn(overdue(t) && 'bg-destructive/5')} data-testid="ticket-row">
                    <td className="px-5 py-3 font-mono text-xs">
                      <Link href={`/staff/tickets/${t.id}`} className="text-primary hover:underline">
                        {t.ticket_no}
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <Link href={`/staff/tickets/${t.id}`} className="font-medium hover:underline">
                        {t.subject}
                      </Link>
                      {student && <span className="block text-xs text-muted-foreground">{student.name_en} · {student.gr_number}</span>}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{CATEGORY[t.category] ?? t.category}</td>
                    <td className="px-3 py-3 text-muted-foreground">{t.assigned_to ? staffName.get(t.assigned_to) ?? 'Staff member' : 'No one yet'}</td>
                    <td className="px-5 py-3">
                      {show === 'done' ? (
                        <span className="text-muted-foreground">{formatDatePk(t.created_at.slice(0, 10))}</span>
                      ) : overdue(t) ? (
                        <Badge variant="destructive">Overdue</Badge>
                      ) : (
                        <span className="text-muted-foreground">{formatDateTimePk(t.sla_due_at)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <LatestOnlyNote shown={all.length} limit={300} what="tickets" />
    </>
  );
}
