import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { StaffImportForm } from './import-form';
import { IMPORT_ROLES } from '@/lib/staff-import';

export const metadata = { title: 'Import staff' };

// Who register_staff_member() allows.
const STAFF_REGISTRAR_ROLES = ['super_admin', 'owner', 'principal', 'hr_manager'];

export const dynamic = 'force-dynamic';

export default async function StaffImportPage() {
  const actor = await getCurrentActor();
  if (!actor || !STAFF_REGISTRAR_ROLES.includes(actor.role)) redirect('/staff');
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, name').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);
  const { data: departments } = await supabase.from('department').select('name_en').order('name_en');
  const guide: { column: string; required: boolean; write: React.ReactNode; example: string }[] = [
    { column: 'Name', required: true, write: 'Full name, as on the CNIC.', example: 'Ayesha Khan' },
    { column: 'Gender', required: true, write: 'Male or Female (M and F also work).', example: 'Female' },
    { column: 'CNIC', required: true, write: '13 digits, with or without dashes.', example: '35202-1234567-8' },
    { column: 'Date of birth', required: true, write: 'Day first.', example: '15/03/1992' },
    { column: 'Date of joining', required: true, write: 'Day first.', example: '01/04/2024' },
    { column: 'Mobile', required: true, write: 'Their mobile number.', example: '0300-1234567' },
    {
      column: 'Role',
      required: false,
      write: (
        <>
          One of: {IMPORT_ROLES.map((r) => r.label).join(', ')}. &quot;Teacher&quot; means Subject Teacher and &quot;HOD&quot; Head of Department. Leave
          it empty if you are not sure; you choose it later.
        </>
      ),
      example: 'Teacher',
    },
    {
      column: 'Department',
      required: false,
      write: departments?.length ? `One of your departments: ${departments.map((d) => d.name_en).join(', ')}. Or leave it empty.` : 'Leave it empty; add departments under Staff → Departments first if you want them.',
      example: departments?.[0]?.name_en ?? '',
    },
    { column: 'Contract type', required: false, write: 'Permanent, Contract or Visiting. Empty means Permanent.', example: 'Permanent' },
    { column: 'Email', required: false, write: 'If they have one, they get an email invitation. Empty: they get a username and password slip.', example: 'ayesha@gmail.com' },
    { column: 'Basic salary', required: false, write: 'Monthly, in rupees. Sets up their payroll from the joining date.', example: '45000' },
  ];

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Import staff"
        description="Add many staff at once from a spreadsheet, with their logins: an email invitation for those with an email, a username slip for the rest."
      />
      <ol className="space-y-2 rounded-lg border bg-card p-5 text-sm">
        <li>
          <span className="font-medium">1. Download the template</span> and open it in Excel.{' '}
          {/* A file download answered by a route handler, not a page to navigate to. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/staff/import/template" className="font-medium underline" data-testid="staff-template-link">
            staff-import-template.csv
          </a>
        </li>
        <li>
          <span className="font-medium">2. Put one staff member on each row,</span> using the guide below for what to write in each column.
        </li>
        <li>
          <span className="font-medium">3. Save it as CSV</span> (Excel: File → Save As → CSV) and upload it below. You will see every row before
          anything is saved.
        </li>
      </ol>
      <section className="rounded-lg border bg-card" data-testid="staff-import-guide">
        <h2 className="border-b px-5 py-3 font-semibold">What to write in each column</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Column</th>
                <th scope="col" className="px-4 py-2 font-medium">What to write</th>
                <th scope="col" className="px-4 py-2 font-medium">Example</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {guide.map((g) => (
                <tr key={g.column} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2 font-medium">
                    {g.column}
                    <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-normal ${g.required ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'}`}>
                      {g.required ? 'Required' : 'Optional'}
                    </span>
                  </td>
                  <td className="px-4 py-2">{g.write}</td>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-muted-foreground">{g.example}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {campus ? (
        <StaffImportForm campusId={campus.id} campusName={campus.name} />
      ) : (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Anyone imported without a role or a login can be given one later from their profile, or from{' '}
        <Link href="/academic-setup/timetable-teachers" className="font-medium text-foreground underline">
          Teachers
        </Link>
        .
      </p>
    </div>
  );
}
