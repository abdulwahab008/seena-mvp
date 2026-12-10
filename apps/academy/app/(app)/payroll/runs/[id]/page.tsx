import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getPayrollRunDetails } from '../../actions';
import { RunDetailDesk } from './run-detail-desk';

export const metadata: Metadata = {
  title: 'Payroll Run Breakdown | Classora',
};

type Params = { id: string };

export default async function PayrollRunDetailPage({
  params,
}: {
  params: Promise<Params>;
}) {
  const resolvedParams = await params;
  const { run, lines } = await getPayrollRunDetails(resolvedParams.id);

  if (!run) {
    notFound();
  }

  // Staff with no salary structure are left out of the run on purpose, but the run said nothing,
  // so a new school saw a PKR 0 payroll with no idea why.
  const supabase = await supabaseServer();
  const { data: activeStaff } = await supabase
    .from('staff')
    .select('id, full_name, employee_code')
    .eq('campus_id', run.campus_id)
    .eq('employment_status', 'active')
    .order('employee_code');
  const paid = new Set(lines.map((l) => l.staff_id));
  const skipped = (activeStaff ?? []).filter((s) => !paid.has(s.id));

  return (
    <div className="space-y-6">
      {skipped.length > 0 && run.status === 'draft' && (
        <p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900" data-testid="payroll-skipped-staff">
          Not in this run because they have no salary structure: {skipped.map((s) => `${s.full_name} (${s.employee_code})`).join(', ')}. Set one under{' '}
          <Link href="/payroll/structures" className="font-medium underline">
            Payroll → Salary structures
          </Link>
          , then generate the run again.
        </p>
      )}
      <RunDetailDesk run={run} lines={lines} />
    </div>
  );
}
