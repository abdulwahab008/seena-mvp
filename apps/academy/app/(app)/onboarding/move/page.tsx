import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { getCurrentActor } from '@/lib/hr/current-role';
import { canCollectFees } from '@/lib/auth/fee-access';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Move your school here' };

export const dynamic = 'force-dynamic';

type Step = { no: number; title: string; text: string; count: string; done: boolean; template: string; href: string; action: string; note?: string; testId: string };

/** One page for a school moving in from another system: the three imports, in order, with how far each has got. */
export default async function MoveYourSchoolPage() {
  const actor = await getCurrentActor();
  if (!actor || !['super_admin', 'owner', 'principal'].includes(actor.role)) redirect('/dashboard');
  const supabase = await supabaseServer();
  const [{ data: campuses }, { data: sessions }] = await Promise.all([
    supabase.from('campus').select('id, name').eq('status', 'active').order('code'),
    supabase.from('academic_session').select('id, name, is_current, campus_id').eq('is_current', true),
  ]);
  const campus = await pickActiveCampus(campuses);
  const session = pickSessionForCampus(sessions, campus?.id);

  if (!campus || !session) {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader title="Move your school here" description="Bring your staff, students and fee balances over from your old system." />
        <p className="rounded-md border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900">
          First set up a campus and its current academic session under{' '}
          <Link href="/sessions" className="font-medium underline">
            Academic Sessions
          </Link>
          .
        </p>
      </div>
    );
  }

  const [{ count: staff }, { count: students }, { count: noLogin }, { data: prevHead }] = await Promise.all([
    supabase.from('staff').select('id', { count: 'exact', head: true }).eq('campus_id', campus.id).eq('employment_status', 'active'),
    supabase.from('enrolment').select('id', { count: 'exact', head: true }).eq('campus_id', campus.id).eq('session_id', session.id).eq('status', 'active').is('deleted_at', null),
    supabase.from('staff').select('id', { count: 'exact', head: true }).eq('campus_id', campus.id).eq('employment_status', 'active').is('user_id', null),
    supabase.from('fee_head').select('id').eq('code', 'PREV_DUES').maybeSingle(),
  ]);
  const { count: dues } = prevHead ? await supabase.from('fee_challan_line').select('id', { count: 'exact', head: true }).eq('fee_head_id', prevHead.id) : { count: 0 };

  const steps: Step[] = [
    {
      no: 1,
      title: 'Staff',
      text: 'One row per person: name, CNIC, mobile, role and, if you like, email and basic salary. Everyone gets an employee code and a login.',
      count: `${staff ?? 0} staff on this campus`,
      done: (staff ?? 0) > 0,
      template: '/staff/import/template',
      href: '/staff/import',
      action: 'Import staff',
      testId: 'move-step-staff',
    },
    {
      no: 2,
      title: 'Students',
      text: 'One row per student, with class and section as you write them ("Class 5", "B"). Missing sections are made for you, and anyone already enrolled is caught.',
      count: `${students ?? 0} students enrolled in ${session.name}`,
      done: (students ?? 0) > 0,
      template: '/students/import/template',
      href: '/students/import',
      action: 'Import students',
      testId: 'move-step-students',
    },
    {
      no: 3,
      title: 'Previous dues',
      text: 'GR number and what each student owes today. Each balance becomes one unpaid challan, shown as arrears on the next one.',
      count: `${dues ?? 0} students with previous dues`,
      done: (dues ?? 0) > 0,
      template: '/fees/opening-balances/template',
      href: '/fees/opening-balances',
      action: 'Bring over dues',
      note: canCollectFees(actor.role) ? undefined : 'The owner or accountant does this step.',
      testId: 'move-step-dues',
    },
  ];

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Move your school here"
        description={`Bring ${campus.name} over from your old system in three uploads. Each one shows every row before anything is saved, and running it again never adds anyone twice.`}
      />
      <ol className="space-y-3">
        {steps.map((s) => (
          <li key={s.no} className="space-y-2 rounded-lg border bg-card p-5" data-testid={s.testId}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">
                {s.no}. {s.title}
              </h2>
              <span className={`rounded px-2 py-0.5 text-xs ${s.done ? 'bg-emerald-50 text-emerald-700' : 'bg-muted text-muted-foreground'}`} data-testid="move-step-count">
                {s.count}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{s.text}</p>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <a href={s.template} className="underline">
                Download the template
              </a>
              {s.note ? (
                <span className="text-muted-foreground">{s.note}</span>
              ) : (
                <Link href={s.href} className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground">
                  {s.action}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
      <section className="space-y-2 rounded-lg border bg-card p-5 text-sm">
        <h2 className="font-semibold">Then</h2>
        <ul className="list-disc space-y-1 pl-5">
          {(noLogin ?? 0) > 0 && (
            <li data-testid="move-no-login">
              {noLogin} staff have no login yet. Give them one from{' '}
              <Link href="/academic-setup/timetable-teachers" className="underline">
                Teachers
              </Link>{' '}
              or their profile.
            </li>
          )}
          <li>
            Give each class its subject teachers on{' '}
            <Link href="/academic-setup/timetable-teachers" className="underline">
              Teachers
            </Link>
            .
          </li>
          <li>
            Set the monthly fees on{' '}
            <Link href="/fees/structure" className="underline">
              Fee Structure
            </Link>
            , then make this month&apos;s challans on{' '}
            <Link href="/fees/challans" className="underline">
              Challans
            </Link>
            . Previous dues appear on them as arrears.
          </li>
        </ul>
      </section>
    </div>
  );
}
