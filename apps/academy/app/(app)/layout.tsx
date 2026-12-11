import { redirect } from 'next/navigation';
import { Building2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabaseServer } from '@/lib/supabase/server';
import { requireSession } from '@/lib/auth/require-session';
import { hasNoCampusAssigned } from '@/lib/campus-scope';
import { logFeatureResolveFailure, resolveFeatureSet } from '@/lib/features';
import { isImpersonationSessionEnded, parseImpersonationClaim } from '@/lib/impersonation';
import { EmptyState } from '@/components/ui/empty-state';
import { AppHeader } from './app-header';
import { buildInbox, inboxTotal } from '@/lib/approvals';
import { signedLogo } from '@/lib/school-brand';
import { pickActiveCampus } from '@/lib/campus-context';
import { ImpersonationBanner } from './impersonation-banner';
import { ImpersonationEnded } from './impersonation-ended';
import { SectionTabs } from './section-tabs';
import { Sidebar } from './sidebar';
import { PORTAL_HOME } from '@/lib/portal/pages';
import { HOSTEL_MENU_ROLES, actsAsFor } from '@/lib/navigation';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/skip-link';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSession();
  const supabase = await supabaseServer();

  // FR-A16. Read off the verified token rather than off a route or a cookie:
  // this is the same claim the database is reading when it decides what the
  // request may see, so the banner cannot disagree with the enforcement.
  const [{ data: verified }, { data: appUser, error: appUserError }] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.from('app_user').select('app_role, tenant_id').eq('user_id', user.id).maybeSingle(),
  ]);
  const imp = parseImpersonationClaim(verified?.claims);

  // AC4: app.auth_tenant_id() re-checks the session and the consent on every
  // RLS-mediated read, so a withdrawal lands here — on the next request —
  // rather than at the next token refresh.
  if (imp && appUserError && isImpersonationSessionEnded(appUserError.message)) {
    return <ImpersonationEnded />;
  }

  // A session with no app_user row would otherwise render this whole shell
  // around an app where every RLS-scoped query legitimately returns nothing.
  // Two very different people land here, so they are told apart before being
  // sent anywhere:
  //
  //  - an activated guardian, who has no app_user row by design (they are
  //    linked through guardian.auth_user_id, and custom_access_token_hook
  //    gives them app_role 'parent'). They have a home — it is the portal.
  //  - anyone else: credentials but no school, e.g. straight from /sign-up.
  if (!appUser) {
    const { data: student } = await supabase
      .from('student_portal_account')
      .select('id, status')
      .eq('user_id', user.id)
      .maybeSingle();
    if (student && student.status === 'active') {
      redirect('/student/timetable');
    }

    const { data: guardian } = await supabase
      .from('guardian')
      .select('id')
      .eq('auth_user_id', user.id)
      .maybeSingle();
    redirect(guardian ? PORTAL_HOME : '/no-school');
  }

  // Everything else the frame needs is asked for together (audit fix ARCH-01): these used to be
  // nine calls one after another before the page itself could start.
  //
  // The feature read may fail without taking the page down: resolveFeatureSet() falls back to the
  // last set that was read successfully, so it is made with a client that hands the failure back.
  const featureClient = await supabaseServer({ failedReads: 'return' });
  const [
    { data: target },
    { data: activeCampuses },
    { data: tenant },
    { data: logo },
    { data: campusRows },
    { count: unreadCount },
    { data: resolved, error: featureError },
    { data: myStaff },
    { data: inboxRows },
    { data: namedWarden },
  ] = await Promise.all([
    imp ? supabase.from('app_user').select('full_name').eq('user_id', imp.sub).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('user_campus').select('campus_id').eq('user_id', user.id).eq('is_active', true),
    supabase.from('tenant').select('name, name_ur, setup_finished_at').limit(1).maybeSingle(),
    supabase.from('branding_asset').select('storage_path').eq('asset_type', 'logo').eq('is_current', true).is('campus_id', null).limit(1).maybeSingle(),
    supabase.from('campus').select('id, name').eq('status', 'active').order('code'),
    supabase.from('user_notification').select('id', { count: 'exact', head: true }).is('read_at', null),
    featureClient.rpc('resolved_features'),
    supabase.from('staff').select('id').eq('user_id', user.id).maybeSingle(),
    // Audit UX-04: what waits for this person's decision. A failure here costs the badge, not the page.
    featureClient.rpc('approvals_inbox'),
    // Audit HR-15: a teacher named as the warden of a hostel block is shown the hostel pages.
    // Not asked for the roles that see them anyway. A failure costs the menu entries, not the page.
    HOSTEL_MENU_ROLES.includes(appUser.app_role) ? Promise.resolve({ data: false }) : featureClient.rpc('am_i_hostel_warden'),
  ]);

  // The banner is built before the campus gate below so it renders on that
  // screen too — an engineer who lands on a dead end must still be told, and
  // still be given the way out.
  const banner: React.ReactNode = imp ? (
    <ImpersonationBanner
      sessionId={imp.sid}
      targetName={target?.full_name ?? 'this user'}
      targetRole={String(verified?.claims.app_role ?? appUser.app_role)}
      engineerEmail={user.email ?? 'your support account'}
      endsAt={imp.exp}
    />
  ) : null;

  // FR-A12 AC4: a campus-scoped role (i.e. not owner/super_admin, whose
  // access is role-based, not user_campus-based) with zero active
  // user_campus rows has nothing to see anywhere — every campus-scoped RLS
  // policy already returns zero rows for them (campus_id = any('{}') is
  // never true), so this is purely a friendlier "why is everything empty"
  // screen, not an additional access-control layer.
  if (hasNoCampusAssigned(appUser.app_role, activeCampuses?.length ?? 0)) {
    return (
      <div className={cn('flex min-h-screen items-center justify-center p-6', imp && 'pt-16')}>
        {banner}
        <EmptyState
          icon={Building2}
          className="max-w-md bg-card"
          title="No campus assigned"
          description="Your account isn't assigned to any campus yet. Ask your school's Owner or Principal to grant you access to one."
          data-testid="no-campus-assigned"
          titleTestId="no-campus-assigned-heading"
          descriptionTestId="no-campus-assigned-message"
        />
      </div>
    );
  }

  const [schoolLogoUrl, activeCampus] = await Promise.all([signedLogo(logo?.storage_path), pickActiveCampus(campusRows)]);
  const schoolName = tenant?.name ?? 'Your school';

  // FR-A17: the resolved flag set travels with the session bootstrap, and a
  // failed resolve falls back to the last-known-good set rather than blacking
  // out every optional module. Hiding a nav item is presentation only — each
  // gated module is enforced by its own RLS policy and write trigger.
  const navState = { setupFinished: !!tenant?.setup_finished_at, hasStaffRecord: !!myStaff, actsAs: actsAsFor({ namedHostelWarden: namedWarden === true }) };
  // Null when no queue is routed to this person: the header then shows no inbox at all.
  const inbox = buildInbox(inboxRows);
  const approvalsWaiting = inbox.length > 0 ? inboxTotal(inbox) : null;
  const { features, stale } = resolveFeatureSet(appUser.tenant_id, resolved, featureError);
  if (stale) logFeatureResolveFailure(appUser.tenant_id, featureError);

  return (
    <div className={cn('app-shell flex min-h-screen bg-background', imp && 'pt-11')}>
      <SkipLink />
      {banner}
      <Sidebar schoolName={schoolName} schoolLogoUrl={schoolLogoUrl} features={features} role={appUser.app_role} navState={navState} userId={user.id} impersonating={!!imp} />
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          email={user.email ?? 'Signed in'}
          role={appUser.app_role}
          schoolName={schoolName}
          schoolLogoUrl={schoolLogoUrl}
          features={features}
          impersonating={!!imp}
          campuses={campusRows ?? []}
          activeCampusId={activeCampus?.id ?? null}
          unreadCount={unreadCount ?? 0}
          navState={navState}
          userId={user.id}
          approvalsWaiting={approvalsWaiting}
        />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto w-full max-w-[90rem] flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8">
          <SectionTabs role={appUser.app_role} features={features} actsAs={navState.actsAs} />
          {children}
        </main>
      </div>
    </div>
  );
}
