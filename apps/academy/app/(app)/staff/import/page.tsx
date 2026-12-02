import Link from 'next/link';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { StaffImportForm } from './import-form';

// Who register_staff_member() allows.
const STAFF_REGISTRAR_ROLES = ['super_admin', 'owner', 'principal', 'hr_manager'];

export const dynamic = 'force-dynamic';

export default async function StaffImportPage() {
  const actor = await getCurrentActor();
  if (!actor || !STAFF_REGISTRAR_ROLES.includes(actor.role)) redirect('/staff');
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, name').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Import staff"
        description="Add many staff at once from a spreadsheet. This creates their staff records; it does not create logins or send any messages."
      />
      <ol className="space-y-2 rounded-lg border bg-card p-5 text-sm">
        <li>
          <span className="font-medium">1. Download the template</span> and open it in Excel.{' '}
          <a href="/staff/import/template" className="font-medium underline" data-testid="staff-template-link">
            staff-import-template.csv
          </a>
        </li>
        <li>
          <span className="font-medium">2. Put one staff member on each row.</span> Dates can be written 15/03/1992. Role can be Teacher, Class
          Teacher, Principal, Accountant and so on. Department and Contract type can be left empty.
        </li>
        <li>
          <span className="font-medium">3. Save it as CSV</span> (Excel: File → Save As → CSV) and upload it below. You will see every row before
          anything is saved.
        </li>
      </ol>
      {campus ? (
        <StaffImportForm campusId={campus.id} campusName={campus.name} />
      ) : (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      )}
      <p className="text-sm text-muted-foreground">
        To give imported staff a login, use{' '}
        <Link href="/users" className="font-medium text-foreground underline">
          Setup → User Accounts
        </Link>
        .
      </p>
    </div>
  );
}
