import Link from '@/components/app-link';
import { Foldaway } from '@/components/ui/foldaway';
import { activeCampusFirst } from '@/lib/campus-context';
import { Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabaseServer } from '@/lib/supabase/server';
import { CreateEnquiryForm } from './create-enquiry-form';
import { EnquiryList } from './enquiry-list';
import { RealtimeEnquiryRefresher } from './realtime-refresher';
import { allRows } from '@/lib/supabase/all-rows';
import { frameCampuses } from '@/lib/frame';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Admissions enquiries' };

export default async function EnquiriesPage() {
  const supabase = await supabaseServer();

  const [{ data: campuses }, { data: sessions }, { data: classLevels }, { data: enquiries }, { data: followups }] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, name, campus_id').order('is_current', { ascending: false }).order('starts_on', { ascending: false }),
    supabase.from('class_level').select('id, code, name_en, ordinal').eq('is_active', true).order('ordinal'),
    // Both in full: past 1,000 enquiries the oldest ones, still open or not, were left off the page.
    allRows((from, to) =>
      supabase
        .from('admission_enquiry')
        .select('id, enquiry_no, child_name, phone_e164, source, status, class_applied_id')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) => supabase.from('admission_followup').select('enquiry_id, due_at').is('completed_at', null).order('due_at').order('id').range(from, to)),
  ]);

  const ordinalById = new Map((classLevels ?? []).map((c) => [c.id, c.ordinal]));
  const nextFollowup = new Map<string, string>();
  for (const f of followups ?? []) if (!nextFollowup.has(f.enquiry_id)) nextFollowup.set(f.enquiry_id, f.due_at);
  const rows = (enquiries ?? []).map((e) => ({
    ...e,
    // fn_submit_application requires a group for ordinals 10-13 (Class 9-12) and ignores it otherwise.
    needsGroup: (ordinalById.get(e.class_applied_id) ?? 0) >= 10 && (ordinalById.get(e.class_applied_id) ?? 0) <= 13,
    nextFollowupAt: nextFollowup.get(e.id) ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader title="Admissions enquiries" description="Capture every walk-in, phone, web and referral enquiry." className="mb-0" />
        <Button asChild size="sm" className="gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm" data-testid="goto-walkin-desk-button">
          <Link href="/admissions/walk-in">
            <Zap className="h-4 w-4" />
            <span>Go to Walk-in Desk</span>
          </Link>
        </Button>
      </div>
      <RealtimeEnquiryRefresher />
      <Foldaway title="Record an enquiry" startOpen={rows.length === 0} data-testid="enquiry-add">
        <CreateEnquiryForm campuses={await activeCampusFirst(campuses)} sessions={sessions ?? []} classLevels={classLevels ?? []} />
      </Foldaway>
      <EnquiryList enquiries={rows} />
    </div>
  );
}
