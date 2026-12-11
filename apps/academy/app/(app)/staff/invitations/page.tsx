import { supabaseServer } from '@/lib/supabase/server';
import { InviteForm } from '../invite-form';
import { InvitationRow } from '../invitation-row';
import { roleLabel } from '@/lib/staff-roles';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor } from '@/lib/hr/current-role';

export const metadata = { title: 'Invitations' };

export const dynamic = 'force-dynamic';

export default async function StaffInvitationsPage() {
  const supabase = await supabaseServer();
  const actor = await getCurrentActor();

  const { data: campuses } = await supabase.from('campus').select('id, name').eq('status', 'active').order('code');
  const { data: invitations } = await supabase
    .from('tenant_invitation')
    .select('id, email, app_role, expires_at, accepted_at')
    .is('accepted_at', null)
    .order('created_at', { ascending: false });

  const firstCampus = (await pickActiveCampus(campuses));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Invitations</h1>
          <p className="text-sm text-muted-foreground">
            Email invitations waiting to be accepted. Staff on the school&apos;s records get their login from their profile under All Staff.
          </p>
        </div>
      </div>
      {firstCampus && actor && ['super_admin', 'owner', 'principal'].includes(actor.role) && (
        <div className="space-y-2 rounded-lg border p-4 bg-muted/10">
          <h2 className="text-sm font-semibold text-foreground">Invite someone to sign in</h2>
          <p className="text-xs text-muted-foreground">
            For someone who needs a login but is not on the staff records, such as a visiting examiner. Staff are registered under All Staff.
          </p>
          <InviteForm campusId={firstCampus.id} actorRole={actor.role} />
        </div>
      )}
      <div className="space-y-2">
        <h2 className="text-sm font-medium text-muted-foreground">Pending invitations</h2>
        {!invitations || invitations.length === 0 ? (
          <p className="text-sm text-muted-foreground">No pending invitations.</p>
        ) : (
          invitations.map((i) => (
            <InvitationRow
              key={i.id}
              id={i.id}
              email={i.email}
              role={roleLabel(i.app_role)}
              expires={new Date(i.expires_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric' })}
            />
          ))
        )}
      </div>
    </div>
  );
}
