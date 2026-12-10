import { supabaseServer } from '@/lib/supabase/server';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { StaffDirectorySearch } from './directory/staff-directory-search';
import { AddStaffModal } from './add-staff-modal';
import type { StaffDirectoryRow } from './directory/actions';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor } from '@/lib/hr/current-role';
import { withLoginRoles } from '@/lib/staff-directory';

// Who register_staff_member() allows.
const STAFF_REGISTRAR_ROLES = ['super_admin', 'owner', 'principal', 'hr_manager'];

export const dynamic = 'force-dynamic';

export default async function StaffPage() {
  const supabase = await supabaseServer();
  const actor = await getCurrentActor();
  const [{ data }, { data: campuses }, { data: subjects }, { data: departments }] = await Promise.all([
    supabase.rpc('search_staff', { p_include_former: false }),
    supabase.from('campus').select('id, name').eq('status', 'active').order('code'),
    supabase.from('subject').select('id, name_en, code').order('name_en'),
    supabase.from('department').select('id, name_en, code').order('code'),
  ]);
  const { data: designations } = await supabase.from('designation').select('id, name_en').order('name_en');

  const firstCampus = (await pickActiveCampus(campuses));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">All Staff</h1>
          <p className="text-sm text-muted-foreground">Add your staff here, or import them from Excel. Only leaders and HR see mobile numbers and ID documents.</p>
        </div>
        {firstCampus && actor && STAFF_REGISTRAR_ROLES.includes(actor.role) && (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/staff/import" data-testid="import-staff-link">
                Import from Excel
              </Link>
            </Button>
          <AddStaffModal
            campusId={firstCampus.id}
            campusName={firstCampus.name}
            subjects={subjects ?? []}
            departments={departments ?? []}
            actorRole={actor.role}
          />
          </div>
        )}
      </div>
      <StaffDirectorySearch
        initialResults={await withLoginRoles((data as Omit<StaffDirectoryRow, 'role' | 'login' | 'alsoTeaches'>[]) ?? [])}
        departments={departments ?? []}
        designations={designations ?? []}
        actorRole={actor?.role ?? ''}
      />
    </div>
  );
}
