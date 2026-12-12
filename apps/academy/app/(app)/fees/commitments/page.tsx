import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { formatPkrCompact } from '@/lib/format-money';
import { formatDatePk, todayPk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { CommitmentStatusButtons, WriteOffDecisionButtons } from './commitment-forms';
import { frameRole } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Fee commitments and bad debts' };

export const dynamic = 'force-dynamic';

type Who = { student: { name_en: string; gr_number: string } | null } | null;

// Two lists, each with its own page in the address: ?ppage= for open promises, ?dpage= for bad
// debts. The tiles add up every open promise and every write-off, not only the rows on show.
export default async function FeeCommitmentsPage({ searchParams }: { searchParams: Promise<{ ppage?: string; dpage?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const today = todayPk();
  const [{ data: appUser }, { rows, window: promiseWindow }, { data: allOpen }, { data: waiting }, { rows: debts, window: debtWindow }, { data: allDebts }, { count: rejectedCount }] = await Promise.all([
    frameRole(),
    readPage(
      (from, to) =>
        supabase
          .from('fee_commitment')
          .select('id, promised_date, amount_paisa, note, enrolment:enrolment_id(student:student_id(name_en, gr_number))', { count: 'exact' })
          .eq('status', 'open')
          .order('promised_date')
          .order('id')
          .range(from, to),
      sp.ppage,
    ),
    allRows((from, to) => supabase.from('fee_commitment').select('promised_date, amount_paisa').eq('status', 'open').order('id').range(from, to)),
    // Write-offs waiting for the owner are all shown; approved ones are paged.
    allRows((from, to) => supabase.from('fee_bad_debt').select('id, amount_paisa, reason, written_off_on, status, decision_note, enrolment:enrolment_id(student:student_id(name_en, gr_number))').eq('status', 'pending').order('written_off_on', { ascending: false }).order('id').range(from, to)),
    readPage(
      (from, to) =>
        supabase
          .from('fee_bad_debt')
          .select('id, amount_paisa, reason, written_off_on, status, decision_note, enrolment:enrolment_id(student:student_id(name_en, gr_number))', { count: 'exact' })
          .eq('status', 'approved')
          .order('written_off_on', { ascending: false })
          .order('id')
          .range(from, to),
      sp.dpage,
    ),
    allRows((from, to) => supabase.from('fee_bad_debt').select('amount_paisa').eq('status', 'approved').order('id').range(from, to)),
    supabase.from('fee_bad_debt').select('id', { count: 'exact', head: true }).eq('status', 'rejected'),
  ]);
  // A principal's write-off waits for the owner; only an approved one has reduced what is owed.
  const canDecide = appUser?.app_role === 'owner' || appUser?.app_role === 'super_admin';
  const rejected = rejectedCount ?? 0;

  const overdue = allOpen.filter((r) => r.promised_date < today);
  const dueToday = allOpen.filter((r) => r.promised_date === today);
  const sum = (xs: { amount_paisa: number }[]) =>
    xs.reduce((s, r) => s + Number(r.amount_paisa), 0);

  const tiles = [
    { label: 'Due today', count: dueToday.length, paisa: sum(dueToday) },
    { label: 'Overdue promises', count: overdue.length, paisa: sum(overdue) },
    { label: 'All open promises', count: allOpen.length, paisa: sum(allOpen) },
    { label: 'Written off as bad debt', count: allDebts.length, paisa: sum(allDebts) },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Fee commitments and bad debts</h1>
        <p className="text-sm text-muted-foreground">
          Promises to pay recorded at the counter or from the defaulter list, and fees written off
          as bad debt.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label}>
            <CardHeader className="p-3">
              <CardDescription>{t.label}</CardDescription>
              <CardTitle className="text-lg">{formatPkrCompact(t.paisa)}</CardTitle>
              <p className="text-xs text-muted-foreground">{t.count} students</p>
            </CardHeader>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open promises</CardTitle>
          <CardDescription>Record a new promise from the Defaulters list.</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <EmptyState
              title="No open promises"
              description="Promises recorded from the defaulter list appear here."
            />
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[640px]" data-testid="commitment-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>GR</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Note</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const s = (r.enrolment as Who)?.student;
                    return (
                      <TableRow key={r.id}>
                        <TableCell>
                          {formatDatePk(r.promised_date)}{' '}
                          {r.promised_date < today ? (
                            <Badge variant="destructive">overdue</Badge>
                          ) : r.promised_date === today ? (
                            <Badge variant="warning">today</Badge>
                          ) : null}
                        </TableCell>
                        <TableCell>{s?.gr_number ?? '—'}</TableCell>
                        <TableCell>{s?.name_en ?? '—'}</TableCell>
                        <TableCell>{formatPkrCompact(Number(r.amount_paisa))}</TableCell>
                        <TableCell className="text-muted-foreground">{r.note ?? ''}</TableCell>
                        <TableCell>
                          <CommitmentStatusButtons id={r.id} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="mt-3">
            <Pager window={promiseWindow} what="open promises, earliest date first" hrefFor={(p) => listHref('/fees/commitments', sp, { ppage: p > 1 ? String(p) : undefined })} />
          </div>
        </CardContent>
      </Card>

      {waiting.length > 0 && (
        <Card data-testid="write-off-waiting">
          <CardHeader>
            <CardTitle className="text-base">Write-offs waiting for the owner</CardTitle>
            <CardDescription>
              Asked for by a principal. Nothing is taken off what the student owes until the owner approves.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Asked on</TableHead>
                    <TableHead>GR</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {waiting.map((d) => {
                    const s = (d.enrolment as Who)?.student;
                    return (
                      <TableRow key={d.id} data-testid={`write-off-waiting-row-${d.id}`}>
                        <TableCell>{formatDatePk(d.written_off_on)}</TableCell>
                        <TableCell>{s?.gr_number ?? '—'}</TableCell>
                        <TableCell>{s?.name_en ?? '—'}</TableCell>
                        <TableCell>{formatPkrCompact(Number(d.amount_paisa))}</TableCell>
                        <TableCell className="text-muted-foreground">{d.reason}</TableCell>
                        <TableCell>
                          {canDecide ? <WriteOffDecisionButtons id={d.id} /> : <Badge variant="warning">waiting for the owner</Badge>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bad debts</CardTitle>
          <CardDescription>
            The owner can write off a defaulter&apos;s dues from the Defaulters list. A principal can ask for one, for a
            student of their own campus; it takes effect when the owner approves it.
            {rejected > 0 && ` ${rejected} request${rejected === 1 ? ' was' : 's were'} rejected and changed nothing.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {debts.length === 0 ? (
            <EmptyState
              title="Nothing written off"
              description="Fees written off as bad debt appear here."
            />
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[560px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>GR</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {debts.map((d) => {
                    const s = (d.enrolment as Who)?.student;
                    return (
                      <TableRow key={d.id}>
                        <TableCell>{formatDatePk(d.written_off_on)}</TableCell>
                        <TableCell>{s?.gr_number ?? '—'}</TableCell>
                        <TableCell>{s?.name_en ?? '—'}</TableCell>
                        <TableCell>{formatPkrCompact(Number(d.amount_paisa))}</TableCell>
                        <TableCell className="text-muted-foreground">{d.reason}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="mt-3">
            <Pager window={debtWindow} what="write-offs" hrefFor={(p) => listHref('/fees/commitments', sp, { dpage: p > 1 ? String(p) : undefined })} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
