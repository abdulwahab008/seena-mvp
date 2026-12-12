import { supabaseServer } from '@/lib/supabase/server';
import { isImpersonatable } from '@/lib/impersonation';
import { ImpersonationView, type ConsentRow, type SessionRow, type UserOption } from './impersonation-view';
import { allRows } from '@/lib/supabase/all-rows';
import { frameRole } from '@/lib/frame';


/** How many revoked or expired consents, and how many ended sessions, the page lists. */
const CONSENT_HISTORY = 20;
const SESSION_HISTORY = 25;
export const metadata = { title: 'Support access' };

// Matches impersonation_consent_read / impersonation_session_read. A Principal
// reads the log but neither grants consent nor impersonates — both of those
// RPCs refuse them, and the panels below are hidden accordingly.
const VIEW_ROLES = ['super_admin', 'owner', 'principal'];

export default async function ImpersonationPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role ?? 'none';
  const canView = VIEW_ROLES.includes(role);

  let users: UserOption[] = [];
  let consents: ConsentRow[] = [];
  let sessions: SessionRow[] = [];
  let history = { consents: 0, sessions: 0 };

  if (canView) {
    const nowIso = new Date().toISOString();
    const consentColumns = 'id, granted_by, granted_at, expires_at, revoked_at, scope, target_user_id';
    const sessionColumns = 'id, support_user_id, target_user_id, target_role, started_at, ends_at, ended_at, end_reason, read_count, write_count, blocked_write_count';
    // Every live consent and every session not yet ended is read in full, so each can be revoked or
    // ended from here; only the history after them is cut (audit UX-07). The latest 20 consents and
    // 25 sessions of any kind used to be read, so an older consent still in force had no Revoke button.
    const [{ data: userRows }, { data: liveConsents }, { data: pastConsents }, { data: openSessions }, { data: pastSessions }] = await Promise.all([
      // Parents are users too, so this list passes 1,000 in a school of any size: read it in full.
      allRows((from, to) => supabase.from('app_user').select('user_id, full_name, app_role').eq('status', 'active').order('full_name').order('user_id').range(from, to)),
      allRows((from, to) =>
        supabase.from('impersonation_consent').select(consentColumns).is('revoked_at', null).gt('expires_at', nowIso).order('granted_at', { ascending: false }).order('id').range(from, to),
      ),
      supabase
        .from('impersonation_consent')
        .select(consentColumns)
        .or(`revoked_at.not.is.null,expires_at.lte.${nowIso}`)
        .order('granted_at', { ascending: false })
        .order('id')
        .limit(CONSENT_HISTORY),
      allRows((from, to) => supabase.from('impersonation_session').select(sessionColumns).is('ended_at', null).order('started_at', { ascending: false }).order('id').range(from, to)),
      supabase.from('impersonation_session').select(sessionColumns).not('ended_at', 'is', null).order('started_at', { ascending: false }).order('id').limit(SESSION_HISTORY),
    ]);
    const consentRows = [...liveConsents, ...(pastConsents ?? [])];
    const sessionRows = [...openSessions, ...(pastSessions ?? [])];
    history = { consents: (pastConsents ?? []).length, sessions: (pastSessions ?? []).length };

    const nameOf = new Map((userRows ?? []).map((u) => [u.user_id, u.full_name]));
    const named = (id: string | null) => (id ? (nameOf.get(id) ?? 'Unknown user') : 'Unknown user');
    const now = Date.now();

    users = (userRows ?? [])
      .filter((u) => isImpersonatable(u.app_role))
      .map((u) => ({ id: u.user_id, name: u.full_name, role: u.app_role }));

    consents = consentRows.map((c) => ({
      id: c.id,
      scope: c.scope,
      targetName: c.scope === 'tenant' ? 'Anyone in the school' : named(c.target_user_id),
      grantedByName: named(c.granted_by),
      grantedAt: c.granted_at,
      expiresAt: c.expires_at,
      revokedAt: c.revoked_at,
      live: c.revoked_at === null && Date.parse(c.expires_at) > now,
    }));

    sessions = sessionRows.map((s) => ({
      id: s.id,
      engineerName: named(s.support_user_id),
      targetName: named(s.target_user_id),
      targetRole: s.target_role,
      startedAt: s.started_at,
      endsAt: s.ends_at,
      endedAt: s.ended_at,
      endReason: s.end_reason,
      readCount: s.read_count,
      writeCount: s.write_count,
      blockedWriteCount: s.blocked_write_count,
      isMine: s.support_user_id === user!.id,
    }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Support access</h1>
        <p className="text-sm text-muted-foreground">
          Platform support can see the product exactly as one of your staff sees it, but only while you say so. Consent
          lasts at most 24 hours and you can withdraw it mid-session; a session lasts at most 60 minutes; and money and results can
          never be changed from inside one.
        </p>
      </div>
      {canView ? (
        <ImpersonationView role={role} users={users} consents={consents} sessions={sessions} history={{ ...history, consentLimit: CONSENT_HISTORY, sessionLimit: SESSION_HISTORY }} />
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="impersonation-forbidden">
          Only an Owner, Principal or platform Super Admin can see support access records.
        </p>
      )}
    </div>
  );
}
