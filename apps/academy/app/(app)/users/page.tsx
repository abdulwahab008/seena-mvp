import { notFound } from 'next/navigation';
import { activeCampusFirst } from '@/lib/campus-context';
import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor } from '@/lib/hr/current-role';
import { rolesToGrant } from '@/lib/staff-roles';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { NewAccountButton } from './new-account-form';
import { UserList } from './user-list';
import { BulkPasswordReset } from './bulk-reset';
import { TwoStepRule } from './two-step-rule';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'User accounts' };

export const dynamic = 'force-dynamic';

const MANAGERS = ['super_admin', 'owner', 'principal'];

export default async function UsersPage() {
  const actor = await getCurrentActor();
  if (!actor || !MANAGERS.includes(actor.role)) notFound();

  const supabase = await supabaseServer();
  const [{ data: accounts, error }, { data: campuses }, { data: tenant }, { data: sections }, { data: portalPolicies }, { data: twoStepRows }, { data: twoStepRule }] =
    await Promise.all([
      // Every account, a page at a time. Parents and students have accounts too, so the list passes
      // 1,000 in an ordinary school, and it is sorted students first: the accounts that fell off the
      // end were the staff.
      allRows((from, to) => supabase.rpc('list_user_accounts').order('kind', { ascending: false }).order('full_name').order('user_id').range(from, to)),
      supabase.from('campus').select('id, name, code').eq('status', 'active').order('code'),
      supabase.from('tenant').select('slug').eq('id', actor.tenantId).maybeSingle(),
      supabase
        .from('class_section')
        .select('id, name, campus_id, class_level(name_en, ordinal)')
        .eq('is_active', true)
        .eq('is_current', true),
      supabase.from('campus_portal_policy').select('campus_id, min_class_for_student_login'),
      supabase.rpc('list_two_step_status'),
      supabase.from('tenant_setting').select('value').eq('key', 'security.two_step_required').maybeSingle(),
    ]);
  const twoStepUserIds = (twoStepRows ?? []).filter((r) => r.enabled).map((r) => r.user_id);
  const campusCode = new Map((campuses ?? []).map((c) => [c.id, c.code]));
  const multiCampus = (campuses ?? []).length > 1;
  const loginClass = new Map((portalPolicies ?? []).map((p) => [p.campus_id, p.min_class_for_student_login]));
  const loginCampuses = (await activeCampusFirst(campuses)).map((c) => ({ ...c, loginClass: loginClass.get(c.id) ?? 6 }));
  const sectionOptions = (sections ?? [])
    .map((s) => ({ s, level: Array.isArray(s.class_level) ? s.class_level[0] : s.class_level }))
    .sort(
      (a, b) =>
        (a.level?.ordinal ?? 0) - (b.level?.ordinal ?? 0) || a.s.name.localeCompare(b.s.name),
    )
    .map(({ s, level }) => ({
      id: s.id,
      label: `${level?.name_en ?? ''} ${s.name}${multiCampus ? ` (${campusCode.get(s.campus_id) ?? ''})` : ''}`.trim(),
    }));
  // Only what the database will accept from this person (app.fn_can_grant_role).
  const roles = rolesToGrant(actor.role);

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="User accounts"
          description={`Every login in your school. Staff with a username sign in as username@${tenant?.slug ?? 'your-school'}.`}
          actions={
            <NewAccountButton
              roles={roles}
              campuses={await activeCampusFirst(campuses)}
              schoolSlug={tenant?.slug ?? ''}
            />
          }
        />
        {error ? (
          <Alert variant="destructive" title="Could not load accounts">
            Reload the page to try again.
          </Alert>
        ) : (
          <>
            <TwoStepRule required={twoStepRule?.value === true} canChange={actor.role === 'owner' || actor.role === 'super_admin'} />
            <UserList accounts={accounts ?? []} roles={roles} currentUserId={actor.userId} twoStepUserIds={twoStepUserIds} />
          </>
        )}
      </div>
      <BulkPasswordReset sections={sectionOptions} campuses={loginCampuses} schoolSlug={tenant?.slug ?? ''} />
    </>
  );
}
