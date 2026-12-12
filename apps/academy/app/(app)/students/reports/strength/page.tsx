import { supabaseServer } from '@/lib/supabase/server';
import { PrintButton } from '@/components/print-button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Student strength report' };

export const dynamic = 'force-dynamic';

type Row = { cls: string; section: string; boys: number; girls: number };

export default async function StrengthReportPage() {
  const supabase = await supabaseServer();
  // Counted in the database: one call, however many students the school has.
  const { data } = await supabase.rpc('student_strength_report');
  const rows: Row[] = (data ?? []).map((r) => ({ cls: r.class_name, section: r.section_name, boys: r.boys, girls: r.girls }));
  const boys = rows.reduce((s, r) => s + r.boys, 0);
  const girls = rows.reduce((s, r) => s + r.girls, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Student strength report</h1>
          <p className="text-sm text-muted-foreground">Active students in each class and section, boys and girls.</p>
        </div>
        <div className="print:hidden">
          <PrintButton />
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No students are enrolled in a section yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Class</TableHead>
              <TableHead>Section</TableHead>
              <TableHead className="text-end">Boys</TableHead>
              <TableHead className="text-end">Girls</TableHead>
              <TableHead className="text-end">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.cls}|${r.section}`} data-testid="strength-row">
                <TableCell className="font-medium">{r.cls}</TableCell>
                <TableCell>{r.section}</TableCell>
                <TableCell className="tabular text-end">{r.boys}</TableCell>
                <TableCell className="tabular text-end">{r.girls}</TableCell>
                <TableCell className="tabular text-end font-medium">{r.boys + r.girls}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow data-testid="strength-total">
              <TableCell colSpan={2}>Total</TableCell>
              <TableCell className="tabular text-end">{boys}</TableCell>
              <TableCell className="tabular text-end">{girls}</TableCell>
              <TableCell className="tabular text-end">{boys + girls}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </div>
  );
}
