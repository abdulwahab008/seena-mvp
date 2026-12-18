import { supabaseServer } from '@/lib/supabase/server';
import { RolloverForm } from './rollover-form';
import { frameCampuses } from '@/lib/frame';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Session rollover' };

export default async function RolloverPage() {
  const supabase = await supabaseServer();

  const [{ data: campuses }, { data: sessions }] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, name, campus_id').order('starts_on', { ascending: false }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title="Session rollover" description="Clone last session&apos;s sections, curriculum maps and teacher allocations into a new one. Enrolments and timetables are never cloned." />
      <RolloverForm campuses={campuses ?? []} sessions={sessions ?? []} />
    </div>
  );
}
