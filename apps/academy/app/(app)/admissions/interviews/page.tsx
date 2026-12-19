import { supabaseServer } from '@/lib/supabase/server';
import { Foldaway } from '@/components/ui/foldaway';
import { BookingForm } from './booking-form';
import { InterviewList, type InterviewRow } from './interview-list';
import { pickActiveCampus } from '@/lib/campus-context';
import { allRows } from '@/lib/supabase/all-rows';
import { frameCampuses } from '@/lib/frame';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Admission interviews' };

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export default async function InterviewsPage() {
  const supabase = await supabaseServer();

  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;

  const [{ data: appRows }, { data: panelRows }, { data: interviewRows }] = await Promise.all([
    campusId
      ? allRows((from, to) =>
          supabase
            .from('admission_application')
            .select('id, application_no, admission_enquiry(child_name)')
            .eq('campus_id', campusId)
            .in('status', ['submitted', 'under_review'])
            .order('id')
            .range(from, to),
        )
      : Promise.resolve({ data: [] as never[] }),
    // Staff only. Parents have accounts too, and without this the panel picker listed them among
    // the staff and, past 1,000 accounts, stopped part-way through the alphabet.
    supabase.from('app_user').select('user_id, full_name, app_role').not('app_role', 'in', '(parent,student)').order('full_name'),
    allRows((from, to) =>
      supabase
        .from('admission_interview')
        .select('id, application_id, starts_at, ends_at, venue, status, panel_user_id, admission_application(application_no, admission_enquiry(child_name))')
        .order('starts_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
  ]);

  const panelNameByUserId = new Map((panelRows ?? []).map((p) => [p.user_id, p.full_name]));

  const applications = (appRows ?? []).map((a) => ({
    id: a.id,
    applicationNo: a.application_no,
    childName: one(a.admission_enquiry)?.child_name ?? 'Unknown',
  }));

  const panelMembers = (panelRows ?? []).map((p) => ({ userId: p.user_id, fullName: p.full_name, appRole: p.app_role }));

  const interviews: InterviewRow[] = (interviewRows ?? []).map((i) => {
    const app = one(i.admission_application);
    return {
      id: i.id,
      applicationId: i.application_id,
      applicationNo: app?.application_no ?? null,
      childName: one(app?.admission_enquiry ?? null)?.child_name ?? 'Unknown',
      panelName: panelNameByUserId.get(i.panel_user_id) ?? 'Unknown',
      startsAt: i.starts_at,
      endsAt: i.ends_at,
      venue: i.venue,
      status: i.status,
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Admission interviews" description="Book conflict-free interview slots against a panel member's calendar." />
      {!campusId ? (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      ) : (
        <>
          <Foldaway title="Book an interview" startOpen={interviews.length === 0} data-testid="interview-add">
            <BookingForm applications={applications} panelMembers={panelMembers} />
          </Foldaway>
          <InterviewList interviews={interviews} />
        </>
      )}
    </div>
  );
}
