import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { roleLabel } from '@/lib/staff-roles';
import { staffUsername } from '@/lib/auth/staff-username';
import { GiveLoginForm } from '../give-login-form';

export const metadata = { title: 'Staff without a login' };

export const dynamic = 'force-dynamic';

// Who create_staff_login() and staff invitations allow.
const CAN_GIVE = ['super_admin', 'owner', 'principal'];

export default async function StaffLoginsPage() {
  const actor = await getCurrentActor();
  if (!actor || !CAN_GIVE.includes(actor.role)) notFound();
  const supabase = await supabaseServer();
  const [{ data: noLogin }, { data: invites }, { data: school }] = await Promise.all([
    supabase.from('staff').select('id, full_name, employee_code, login_role').is('user_id', null).eq('employment_status', 'active').order('full_name'),
    supabase.from('tenant_invitation').select('id, email, staff_id').not('staff_id', 'is', null).is('accepted_at', null),
    supabase.from('tenant').select('slug').limit(1).maybeSingle(),
  ]);
  const inviteOf = new Map((invites ?? []).map((i) => [i.staff_id, i]));
  const staff = noLogin ?? [];

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Staff without a login"
        description="Give each person a username and password, or email them an invite. Teachers need a login before you can give them subjects."
      />
      {staff.length === 0 ? (
        <EmptyState title="Everyone has a login" description="New staff show here until you give them a login." />
      ) : (
        <ul className="divide-y rounded-lg border bg-card" data-testid="staff-without-login">
          {staff.map((s) => {
            const invite = inviteOf.get(s.id);
            return (
              <li key={s.id} className="space-y-2 px-5 py-4" data-testid="no-login-row">
                <p className="text-sm">
                  <Link href={`/staff/${s.id}`} className="font-medium hover:underline">
                    {s.full_name}
                  </Link>{' '}
                  <span className="text-xs text-muted-foreground">{s.employee_code}</span>
                  {s.login_role ? (
                    <span className="ml-2 text-xs text-muted-foreground">{roleLabel(s.login_role)}</span>
                  ) : (
                    <span className="ml-2 rounded bg-warning-muted px-1.5 py-0.5 text-xs text-warning">Role not set</span>
                  )}
                </p>
                <GiveLoginForm
                  staffId={s.id}
                  suggestedUsername={staffUsername(s.full_name)}
                  schoolCode={school?.slug ?? null}
                  compact
                  defaultRole={s.login_role}
                  actorRole={actor.role}
                  pending={invite ? { id: invite.id, email: invite.email } : null}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
