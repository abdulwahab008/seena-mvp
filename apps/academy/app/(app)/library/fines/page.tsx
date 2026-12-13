import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { libraryViewer } from '@/lib/library-session';
import { formatPkrCompact } from '@/lib/format-money';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FineActions } from './fine-actions';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Library fines' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function LibraryFinesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const { supabase, role } = await libraryViewer();
  const canSettle = role !== null && ['accountant', 'principal', 'owner', 'super_admin'].includes(role);

  const [{ data: outstanding }, { rows: loans, window }] = await Promise.all([
    // Everyone who owes, in full: this is the list fines are collected from.
    allRows((from, to) =>
      supabase
        .from('v_borrower_outstanding_fine')
        .select('borrower_id, outstanding_paisa, loans_with_fines, block_threshold, is_blocked')
        .order('outstanding_paisa', { ascending: false })
        .order('campus_id')
        .order('borrower_id')
        .range(from, to),
    ),
    // The register by loan: one page of the loans that were ever fined, latest due date first, each
    // with every one of its fine rows (one per late day, capped per loan).
    readPage(
      (from, to) =>
        supabase
          .from('library_loan')
          .select('id, due_on, copy:copy_id(title:title_id(title)), fines:library_fine!inner(amount, status)', { count: 'exact' })
          .order('due_on', { ascending: false })
          .order('id')
          .range(from, to),
      sp.page,
    ),
  ]);

  const ids = (outstanding ?? []).map((o) => o.borrower_id!);
  const [{ data: students }, { data: staff }] = await Promise.all([
    allRowsFor(ids, (batch, from, to) => supabase.from('student').select('id, name_en, gr_number').in('id', batch).order('id').range(from, to)),
    allRowsFor(ids, (batch, from, to) => supabase.from('app_user').select('user_id, full_name').in('user_id', batch).order('user_id').range(from, to)),
  ]);
  const names = new Map<string, string>([...(students ?? []).map((s) => [s.id, `${s.name_en} (GR ${s.gr_number})`] as const), ...(staff ?? []).map((s) => [s.user_id, s.full_name] as const)]);

  const perLoan = new Map<string, { title: string; dueOn: string; total: number; outstanding: number; days: number }>();
  for (const loan of loans) {
    const fines = loan.fines ?? [];
    perLoan.set(loan.id, {
      title: one(one(loan.copy)?.title ?? null)?.title ?? '',
      dueOn: loan.due_on,
      total: fines.reduce((t, f) => t + f.amount, 0),
      outstanding: fines.reduce((t, f) => t + (f.status === 'outstanding' ? f.amount : 0), 0),
      days: fines.length,
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Library fines"
        description="Overdue fines accrue every night at 02:00 Karachi time, one row per late day, capped per loan. Borrowers whose unpaid fines reach the campus block threshold cannot borrow. Fines are settled or waived with a reason, never deleted."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Unpaid fines by borrower</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="fine-table">
            <TableHeader>
              <TableRow>
                <TableHead>Borrower</TableHead>
                <TableHead>Outstanding</TableHead>
                <TableHead>Loans</TableHead>
                <TableHead>Block at</TableHead>
                <TableHead>Status</TableHead>
                {canSettle && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(outstanding ?? []).map((o) => (
                <TableRow key={o.borrower_id!} data-testid="fine-row">
                  <TableCell>{names.get(o.borrower_id!) ?? 'You / your child'}</TableCell>
                  <TableCell className="font-medium">{formatPkrCompact(o.outstanding_paisa ?? 0)}</TableCell>
                  <TableCell>{o.loans_with_fines}</TableCell>
                  <TableCell>{o.block_threshold != null ? formatPkrCompact(o.block_threshold) : 'Never'}</TableCell>
                  <TableCell>{o.is_blocked ? <Badge variant="destructive">Blocked</Badge> : <Badge variant="outline">Can borrow</Badge>}</TableCell>
                  {canSettle && (
                    <TableCell>
                      <FineActions borrowerId={o.borrower_id!} name={names.get(o.borrower_id!) ?? 'borrower'} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {(outstanding ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-3 text-muted-foreground">
                    No unpaid library fines.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Fine register by loan</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="loan-fine-table">
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Days fined</TableHead>
                <TableHead>Total fine</TableHead>
                <TableHead>Still unpaid</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...perLoan.entries()].map(([loanId, l]) => (
                <TableRow key={loanId}>
                  <TableCell>{l.title}</TableCell>
                  <TableCell>{l.dueOn}</TableCell>
                  <TableCell>{l.days}</TableCell>
                  <TableCell>{formatPkrCompact(l.total)}</TableCell>
                  <TableCell>{formatPkrCompact(l.outstanding)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-3">
            <Pager window={window} what="fined loans, latest due date first" hrefFor={(p) => listHref('/library/fines', sp, { page: p > 1 ? String(p) : undefined })} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
