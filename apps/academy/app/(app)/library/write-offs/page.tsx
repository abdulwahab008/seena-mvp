import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { libraryViewer } from '@/lib/library-session';
import { formatPkrCompact } from '@/lib/format-money';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ReverseButton, WriteOffForm } from './write-off-forms';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Lost copies and write-offs' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const BASIS: Record<string, string> = { purchase_cost: 'Purchase cost', market: 'Market value', multiple: 'Cost x multiplier' };

export default async function LibraryWriteOffsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const { supabase, role } = await libraryViewer();
  const canWrite = role !== null && ['librarian', 'principal', 'owner', 'super_admin'].includes(role);

  const { rows, window } = await readPage(
    (from, to) =>
      supabase
        .from('library_write_off')
        .select('id, borrower_id, declared_at, basis, multiplier, base_amount, fine_component, charge_amount, reversal_of, reversed_at, reason, recovery_note, copy:copy_id(accession_no, title:title_id(title))', { count: 'exact' })
        .order('declared_at', { ascending: false })
        .order('id')
        .range(from, to),
    sp.page,
  );
  const ids = [...new Set(rows.map((r) => r.borrower_id).filter((x): x is string => !!x))];
  const [{ data: students }, { data: staff }] = await Promise.all([
    ids.length ? supabase.from('student').select('id, name_en').in('id', ids) : Promise.resolve({ data: [] as { id: string; name_en: string }[] }),
    ids.length ? supabase.from('app_user').select('user_id, full_name').in('user_id', ids) : Promise.resolve({ data: [] as { user_id: string; full_name: string }[] }),
  ]);
  const names = new Map<string, string>([...(students ?? []).map((s) => [s.id, s.name_en] as const), ...(staff ?? []).map((s) => [s.user_id, s.full_name] as const)]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lost copies and write-offs"
        description="A lost copy is written off and the replacement cost plus accrued fines is added once to the student's fees as a library charge. A found copy is reversed with a credit note: nothing is deleted and the accession number is never reused."
      />
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Declare a copy lost</CardTitle>
          </CardHeader>
          <CardContent>
            <WriteOffForm />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Write-off register</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="write-off-table">
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Accession</TableHead>
                <TableHead>Borrower</TableHead>
                <TableHead>Basis</TableHead>
                <TableHead>Fine</TableHead>
                <TableHead>Charge</TableHead>
                <TableHead>State</TableHead>
                {canWrite && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const copy = one(r.copy);
                const isReversal = !!r.reversal_of;
                return (
                  <TableRow key={r.id} data-testid="write-off-row">
                    <TableCell>{new Date(r.declared_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })}</TableCell>
                    <TableCell>{one(copy?.title ?? null)?.title}</TableCell>
                    <TableCell className="font-mono">{copy?.accession_no}</TableCell>
                    <TableCell>{r.borrower_id ? (names.get(r.borrower_id) ?? 'Borrower') : 'None (lost from shelf)'}</TableCell>
                    <TableCell>{BASIS[r.basis]}{r.basis === 'multiple' ? ` x ${r.multiplier}` : ''}</TableCell>
                    <TableCell>{formatPkrCompact(r.fine_component)}</TableCell>
                    <TableCell className="font-medium">{isReversal ? `-${formatPkrCompact(r.charge_amount)}` : formatPkrCompact(r.charge_amount)}</TableCell>
                    <TableCell>
                      {isReversal ? <Badge variant="info">Reversal (credit note)</Badge> : r.reversed_at ? <Badge variant="outline">Reversed</Badge> : <Badge variant="destructive">Written off</Badge>}
                      {r.recovery_note && <span className="ml-2 text-xs text-muted-foreground">{r.recovery_note}</span>}
                    </TableCell>
                    {canWrite && <TableCell>{!isReversal && !r.reversed_at && <ReverseButton writeOffId={r.id} />}</TableCell>}
                  </TableRow>
                );
              })}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-3 text-muted-foreground">
                    Nothing has been written off.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Pager window={window} what="write-offs" hrefFor={(p) => listHref('/library/write-offs', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
