import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { QualificationRegistry, type QualificationRow, type StaffOption } from './qualification-registry';

export const metadata = { title: 'Qualifications' };

export const dynamic = 'force-dynamic';

const HR_ROLES = ['super_admin', 'owner', 'principal', 'hr_manager'];
const NOT_STAFF = ['parent', 'student'];

export default async function StaffQualificationsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: me }, { data: records }, { data: logins }, { data: rows }] = await Promise.all([
    supabase.from('app_user').select('user_id, app_role').eq('user_id', user!.id).maybeSingle(),
    supabase.from('staff').select('id, full_name, employee_code, user_id').neq('employment_status', 'exited').order('full_name'),
    supabase.from('app_user').select('user_id, full_name, app_role').eq('status', 'active').not('app_role', 'in', '(parent,student)').order('full_name'),
    supabase
      .from('staff_qualification')
      .select('id, staff_id, staff_record_id, level, discipline, institution, year_completed, verification_status, document_id')
      .order('created_at', { ascending: false }),
  ]);
  const canManage = HR_ROLES.includes(me?.app_role ?? '');

  // Everyone on staff, by their staff record; plus anyone who signs in as staff but has no record yet.
  const linked = new Set((records ?? []).map((r) => r.user_id).filter(Boolean));
  const everyone: (StaffOption & { userId: string | null })[] = [
    ...(records ?? []).map((r) => ({ id: r.id, name: `${r.full_name} (${r.employee_code})`, userId: r.user_id })),
    ...(logins ?? [])
      .filter((u) => !linked.has(u.user_id) && !NOT_STAFF.includes(u.app_role) && u.app_role !== 'owner')
      .map((u) => ({ id: u.user_id, name: u.full_name, userId: u.user_id })),
  ];
  const staff = canManage ? everyone : everyone.filter((s) => s.userId === user!.id);

  const recordName = new Map((records ?? []).map((r) => [r.id, r.full_name]));
  const loginName = new Map((logins ?? []).map((u) => [u.user_id, u.full_name]));
  const qualifications: QualificationRow[] = (rows ?? []).map((q) => ({
    id: q.id,
    staffName: (q.staff_record_id && recordName.get(q.staff_record_id)) || (q.staff_id && loginName.get(q.staff_id)) || 'Former staff',
    level: q.level,
    discipline: q.discipline,
    institution: q.institution,
    year_completed: q.year_completed,
    verification_status: q.verification_status,
    document_id: q.document_id,
  }));

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Qualifications"
        description="Degrees and certificates of each staff member, checked by HR. Boards ask for these at affiliation inspections."
      />
      <QualificationRegistry staff={staff} qualifications={qualifications} canVerify={canManage} />
    </div>
  );
}
