import { Suspense } from 'react';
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
import { loadFrame } from '@/lib/frame';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSession();
  const supabase = await supabaseServer();

  // FR-A16. Read off the verified token rather than off a route or a cookie:
  // this is the same claim the database is reading when it decides what the
  // request may see, so the banner cannot disagree with the enforcement.
  //
  // Everything else the frame needs comes from one call (audit fix ARCH-01, lib/frame.ts). It used
  // to be eleven reads before the page itself could start.
  const [{ data: verified }, answer] = await Promise.all([supabase.auth.getClaims(), loadFrame()]);
  const imp = parseImpersonationClaim(verified?.claims);

  // AC4: app.auth_tenant_id() re-checks the session and the consent on every
  // RLS-mediated read, so a withdrawal lands here — on the next request —
  // rather than at the next token refresh.
  if (imp && answer.kind === 'refused' && isImpersonationSessionEnded(answer.message)) {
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
  if (answer.kind !== 'staff') {
    // The frame says which of them this is. If the database refused the frame itself, the two
    // questions are asked directly, as they were before there was a frame.
    const who = answer.kind === 'no-staff-account' ? answer : await whoHasNoStaffAccount(supabase, user.id);
    if (who.studentAccountStatus === 'active') {
      redirect('/student/timetable');
    }
    redirect(who.isGuardian ? PORTAL_HOME : '/no-school');
  }

  const frame = answer.frame;
  const appUser = frame.appUser;
  const tenant = frame.tenant;
  const campusRows = frame.campuses;
  // A teacher named as the warden of a hostel block is shown the hostel pages (audit HR-15). The
  // roles that see them anyway are not asked.
  const namedWarden = !HOSTEL_MENU_ROLES.includes(appUser.app_role) && frame.hostelWarden;
  // The modules may fail to resolve without taking the page down: resolveFeatureSet() falls back
  // to the last set that was read successfully.
  const featureError = frame.featuresError ? { message: frame.featuresError } : null;

  // The banner is built before the campus gate below so it renders on that
  // screen too — an engineer who lands on a dead end must still be told, and
  // still be given the way out.
  const banner: React.ReactNode = imp ? (
    <ImpersonationBanner
      sessionId={imp.sid}
      targetName={frame.impersonatedName ?? 'this user'}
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
  if (hasNoCampusAssigned(appUser.app_role, frame.activeCampusIds.length)) {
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

  const [schoolLogoUrl, activeCampus] = await Promise.all([signedLogo(frame.logoPath), pickActiveCampus(campusRows)]);
  const schoolName = tenant?.name ?? 'Your school';

  // FR-A17: the resolved flag set travels with the session bootstrap, and a
  // failed resolve falls back to the last-known-good set rather than blacking
  // out every optional module. Hiding a nav item is presentation only — each
  // gated module is enforced by its own RLS policy and write trigger.
  const navState = { setupFinished: !!tenant?.setup_finished_at, hasStaffRecord: !!frame.staffId, actsAs: actsAsFor({ namedHostelWarden: namedWarden }) };
  // Null when no queue is routed to this person: the header then shows no inbox at all.
  const inbox = buildInbox(frame.inbox);
  const approvalsWaiting = inbox.length > 0 ? inboxTotal(inbox) : null;
  const { features, stale } = resolveFeatureSet(appUser.tenant_id, frame.features, featureError);
  if (stale) logFeatureResolveFailure(appUser.tenant_id, featureError);

  return (
    <div className={cn('app-shell flex min-h-screen bg-background', imp && 'pt-11')}>
      <SkipLink />
      {banner}
      <Sidebar schoolName={schoolName} schoolLogoUrl={schoolLogoUrl} features={features} role={appUser.app_role} navState={navState} userId={user.id} impersonating={!!imp} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Hydrate the interactive navigation separately from the page. A delayed
            navigation bundle must not restart hydration of the main landmark. */}
        <Suspense fallback={<div aria-hidden className="h-14 shrink-0" />}>
          <AppHeader
            email={user.email ?? 'Signed in'}
            role={appUser.app_role}
            schoolName={schoolName}
            schoolLogoUrl={schoolLogoUrl}
            features={features}
            impersonating={!!imp}
            campuses={campusRows.map((c) => ({ id: c.id, name: c.name }))}
            activeCampusId={activeCampus?.id ?? null}
            unreadCount={frame.unreadNotifications}
            navState={navState}
            userId={user.id}
            approvalsWaiting={approvalsWaiting}
          />
        </Suspense>
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto w-full max-w-[90rem] flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8">
          <Suspense fallback={null}>
            <SectionTabs role={appUser.app_role} features={features} actsAs={navState.actsAs} />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
}

/** Asked directly only when the frame itself was refused: is this a student, a parent, or neither. */
async function whoHasNoStaffAccount(
  supabase: Awaited<ReturnType<typeof supabaseServer>>,
  userId: string,
): Promise<{ studentAccountStatus: string | null; isGuardian: boolean }> {
  const [{ data: student }, { data: guardian }] = await Promise.all([
    supabase.from('student_portal_account').select('id, status').eq('user_id', userId).maybeSingle(),
    supabase.from('guardian').select('id').eq('auth_user_id', userId).maybeSingle(),
  ]);
  return { studentAccountStatus: student?.status ?? null, isGuardian: !!guardian };
}
