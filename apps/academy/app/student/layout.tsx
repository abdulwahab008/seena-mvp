import Link from '@/components/app-link';
import { requireSession } from '@/lib/auth/require-session';
import { supabaseServer } from '@/lib/supabase/server';
import { schoolBrand } from '@/lib/school-brand';
import { isFeatureEnabled } from '@/lib/features';
import { schoolFeatureState } from '@/lib/features-server';
import { switchFor } from '@/lib/module-switches';
import { ForcePasswordChange } from './force-password-change';
import { Button } from '@/components/ui/button';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/skip-link';
import { Calendar, BookOpen, Clock, Award, LogOut, GraduationCap, ListChecks, Video } from 'lucide-react';

const STUDENT_NAV_LINKS = [
  { href: '/student/timetable', label: 'Timetable', icon: Clock },
  { href: '/student/homework', label: 'Homework', icon: BookOpen },
  { href: '/student/attendance', label: 'Attendance', icon: Calendar },
  { href: '/student/results', label: 'Results', icon: Award },
  { href: '/student/quizzes', label: 'Quizzes', icon: ListChecks },
  { href: '/student/live-classes', label: 'Live classes', icon: Video },
];

export const metadata = { title: { default: 'Student Portal', template: '%s · Student Portal' } };

export default async function StudentPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const sessionUser = await requireSession();
  const supabase = await supabaseServer();

  // Query student portal account linked to current user
  const { data: portalAccount } = await supabase
    .from('student_portal_account')
    .select('id, status, must_change_password, student:student_id(id, name_en, gr_number)')
    .eq('user_id', sessionUser.id)
    .maybeSingle();

  if (!portalAccount || portalAccount.status !== 'active') {
    return (
      <div className="flex min-h-[80vh] items-center justify-center p-6">
        <div className="max-w-md text-center">
          <GraduationCap className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
          <h1 className="text-xl font-bold">Portal Access Unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your student portal account is inactive or has been deprovisioned. Please contact your school administrator or campus office.
          </p>
        </div>
      </div>
    );
  }

  const student = Array.isArray(portalAccount.student)
    ? portalAccount.student[0]
    : portalAccount.student;

  // AC 4: First login forces password change before any screen renders
  if (portalAccount.must_change_password) {
    return <ForcePasswordChange studentName={student?.name_en} />;
  }

  const brand = await schoolBrand();
  // A module the school has switched off is left out of the menu (its pages are closed anyway).
  const switches = await schoolFeatureState();
  const links = switches.known ? STUDENT_NAV_LINKS.filter((link) => isFeatureEnabled(switches.features, switchFor(link.href))) : STUDENT_NAV_LINKS;

  return (
    <div className="min-h-screen bg-background">
      <SkipLink />
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            {brand?.logoUrl ? (
              <img src={brand.logoUrl} alt="" className="h-10 w-10 object-contain" data-testid="school-logo" />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <GraduationCap className="h-6 w-6" />
              </div>
            )}
            <div>
              {brand && <p className="mb-1 text-xs font-medium text-muted-foreground" data-testid="student-portal-school">{brand.name}</p>}
              <h1 className="text-base font-semibold leading-none">Student Portal</h1>
              <p className="mt-1 text-xs text-muted-foreground">
                <span>{student?.name_en}</span> · <span className="whitespace-nowrap">GR {student?.gr_number}</span>
              </p>
            </div>
          </div>

          <form action="/api/auth/sign-out" method="POST">
            <Button variant="ghost" size="sm" type="submit" className="gap-2 text-muted-foreground hover:text-foreground">
              <LogOut className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Sign out</span>
            </Button>
          </form>
        </div>

        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <nav className="-mx-4 flex gap-6 overflow-x-auto whitespace-nowrap px-4 text-sm sm:mx-0 sm:px-0">
            {links.map((link) => {
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className="flex items-center gap-2 border-b-2 border-transparent py-3 font-medium text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                >
                  <Icon className="h-4 w-4" />
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-5xl p-4 focus:outline-none sm:p-6">
        {children}
      </main>
    </div>
  );
}
