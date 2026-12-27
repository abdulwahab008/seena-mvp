import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { formatDatePk } from '@/lib/dates';
import { PrintButton } from '@/components/print-button';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Staff list' };

export const dynamic = 'force-dynamic';

const CONTRACT: Record<string, string> = { permanent: 'Permanent', contract: 'Contract', probation: 'Probation', visiting: 'Visiting', part_time: 'Part time' };

export default async function StaffListReportPage() {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from('staff')
    .select('id, full_name, employee_code, gender, doj, contract_type, department:department_id(name_en), designation:designation_id(name_en)')
    .eq('employment_status', 'active')
    .order('full_name');

  return (
    <>
      <PageHeader title="Staff list" description={`Everyone currently working, ${data?.length ?? 0} in all.`} actions={<div className="print:hidden"><PrintButton /></div>} />
      {error ? (
        <p className="text-sm text-destructive">Could not load staff. Try again.</p>
      ) : (data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No active staff yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Designation</TableHead>
              <TableHead>Department</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Contract</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data ?? []).map((s, i) => (
              <TableRow key={s.id} data-testid="staff-list-row">
                <TableCell className="tabular text-muted-foreground">{i + 1}</TableCell>
                <TableCell className="font-medium">{s.full_name}</TableCell>
                <TableCell className="tabular">{s.employee_code}</TableCell>
                <TableCell>{one(s.designation)?.name_en ?? '—'}</TableCell>
                <TableCell>{one(s.department)?.name_en ?? '—'}</TableCell>
                <TableCell className="tabular">{formatDatePk(s.doj)}</TableCell>
                <TableCell>{CONTRACT[s.contract_type] ?? s.contract_type}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
