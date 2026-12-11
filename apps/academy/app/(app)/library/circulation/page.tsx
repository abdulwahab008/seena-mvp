import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { libraryViewer } from '@/lib/library-session';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { IssueDesk } from './issue-desk';
import { ReturnDesk } from './return-desk';
import { RenewButton } from '../reservations/reservation-forms';
import { RemindOverdueButton } from './remind-overdue-button';
import { pickActiveCampus } from '@/lib/campus-context';
import { Pager } from '@/components/ui/list-controls';
import { pageWindow } from '@/lib/list-controls';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Circulation desk' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const PAGE_SIZE = 50;

export default async function LibraryCirculationPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const { supabase, isStaff } = await libraryViewer();
  if (!isStaff) {
    return (
      <div className="space-y-6">
        <PageHeader title="Circulation desk" description="The circulation desk is for library staff. Your own loans are in the portal." />
      </div>
    );
  }

  // Audit UX-07: every open loan, soonest due first, a page at a time; the heading counts all of
  // them and the overdue reminder looks at all of them, not at the first 200.
  const today = todayIso();
  const requestedPage = Number(sp.page) || 1;
  const from = (Math.max(1, requestedPage) - 1) * PAGE_SIZE;
  const [{ data: loans, count }, { count: overdue }] = await Promise.all([
    supabase
      .from('library_loan')
      .select('id, borrower_id, borrower_role, issued_at, due_on, copy:copy_id(accession_no, title:title_id(title))', { count: 'exact' })
      .is('returned_at', null)
      .order('due_on')
      .order('id')
      .range(from, from + PAGE_SIZE - 1),
    supabase.from('library_loan').select('id', { count: 'exact', head: true }).is('returned_at', null).eq('borrower_role', 'student').lt('due_on', today),
  ]);
  const pager = pageWindow(count ?? 0, PAGE_SIZE, requestedPage);
  const ids = [...new Set((loans ?? []).map((l) => l.borrower_id))];
  const [{ data: students }, { data: staff }] = await Promise.all([
    ids.length ? supabase.from('student').select('id, name_en').in('id', ids) : Promise.resolve({ data: [] as { id: string; name_en: string }[] }),
    ids.length ? supabase.from('app_user').select('user_id, full_name').in('user_id', ids) : Promise.resolve({ data: [] as { user_id: string; full_name: string }[] }),
  ]);
  const names = new Map<string, string>([...(students ?? []).map((s) => [s.id, s.name_en] as const), ...(staff ?? []).map((s) => [s.user_id, s.full_name] as const)]);
  const { data: campuses } = await frameCampuses();
  const campus = await pickActiveCampus(campuses);

  return (
    <div className="space-y-6">
      <PageHeader title="Circulation desk" description="Look up the borrower by card or name, then scan the book. Limits, unpaid-fine blocks and due dates (rolled past holidays) are enforced by the database." />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Issue a book</CardTitle>
        </CardHeader>
        <CardContent>
          <IssueDesk />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Return a book</CardTitle>
        </CardHeader>
        <CardContent>
          <ReturnDesk />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span data-testid="open-loans-title">Open loans ({(count ?? 0).toLocaleString('en-PK')})</span>
            {campus && (overdue ?? 0) > 0 && <RemindOverdueButton campusId={campus.id} />}
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="open-loans">
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Accession</TableHead>
                <TableHead>Borrower</TableHead>
                <TableHead>Due</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(loans ?? []).map((l) => {
                const copy = one(l.copy);
                const title = copy ? one(copy.title) : null;
                return (
                  <TableRow key={l.id} data-testid="loan-row">
                    <TableCell>{title?.title}</TableCell>
                    <TableCell className="font-mono">{copy?.accession_no}</TableCell>
                    <TableCell>{names.get(l.borrower_id) ?? l.borrower_role}</TableCell>
                    <TableCell>
                      {l.due_on} {l.due_on < today && <Badge variant="destructive">Overdue</Badge>}
                    </TableCell>
                    <TableCell>
                      <RenewButton loanId={l.id} />
                    </TableCell>
                  </TableRow>
                );
              })}
              {(loans ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-3 text-muted-foreground">
                    No books are out.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <div className="mt-3">
            <Pager window={pager} hrefFor={(p) => (p > 1 ? `/library/circulation?page=${p}` : '/library/circulation')} what={pager.total === 1 ? 'book on loan' : 'books on loan'} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
