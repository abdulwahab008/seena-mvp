import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { libraryViewer } from '@/lib/library-session';
import { formatPkrCompact } from '@/lib/format-money';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PolicyForm } from './policy-form';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Borrowing policy' };

export default async function LibraryPoliciesPage() {
  const { supabase, role } = await libraryViewer();
  const canEdit = role !== null && ['principal', 'super_admin', 'owner'].includes(role);

  const [{ data: policies }, { data: campusRows }, { data: levels }] = await Promise.all([
    supabase.from('library_borrower_policy').select('*').order('role').order('effective_from', { ascending: false }),
    frameCampuses(),
    supabase.from('class_level').select('ordinal, name_en').order('ordinal'),
  ]);
  const campuses = (campusRows ?? []).map((c) => ({ id: c.id, name: c.name }));
  const classes = (levels ?? []).map((l) => ({ ordinal: l.ordinal, name: l.name_en }));
  const className = (o: number) => classes.find((c) => c.ordinal === o)?.name ?? `Level ${o}`;
  const campusName = (id: string | null) => (id ? (campuses.find((c) => c.id === id)?.name ?? 'Campus') : 'All campuses');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Borrowing policy"
        description="Loan limits, periods, renewals and fines per borrower role and class band. A class band beats the role-wide row, a campus row beats the school-wide row, and the latest effective date wins. Each loan keeps a snapshot of the policy it was issued under."
      />
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add or change a policy</CardTitle>
          </CardHeader>
          <CardContent>
            <PolicyForm campuses={campuses} classes={classes} />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Policies in force and scheduled</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="policy-table">
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead>Band</TableHead>
                <TableHead>Campus</TableHead>
                <TableHead>Loans</TableHead>
                <TableHead>Days</TableHead>
                <TableHead>Renewals</TableHead>
                <TableHead>Fine / day</TableHead>
                <TableHead>Cap</TableHead>
                <TableHead>Block at</TableHead>
                <TableHead>Effective</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(policies ?? []).map((p) => (
                <TableRow key={p.id} data-testid="policy-row">
                  <TableCell className="capitalize">{p.role}</TableCell>
                  <TableCell>{p.class_band_from != null && p.class_band_to != null ? `${className(p.class_band_from)} to ${className(p.class_band_to)}` : 'All'}</TableCell>
                  <TableCell>{campusName(p.campus_id)}</TableCell>
                  <TableCell>{p.max_loans}</TableCell>
                  <TableCell>{p.loan_days}</TableCell>
                  <TableCell>{p.max_renewals}</TableCell>
                  <TableCell>{formatPkrCompact(p.fine_per_day)}</TableCell>
                  <TableCell>{p.fine_cap != null ? formatPkrCompact(p.fine_cap) : 'None'}</TableCell>
                  <TableCell>{p.block_threshold != null ? formatPkrCompact(p.block_threshold) : 'Never'}</TableCell>
                  <TableCell>{p.effective_from}</TableCell>
                </TableRow>
              ))}
              {(policies ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} className="py-3 text-muted-foreground">
                    No policy yet: nobody can borrow until the Principal sets one.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
