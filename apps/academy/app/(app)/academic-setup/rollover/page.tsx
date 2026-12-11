import { supabaseServer } from '@/lib/supabase/server';
import { RolloverForm } from './rollover-form';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Session rollover' };

export default async function RolloverPage() {
  const supabase = await supabaseServer();

  const [{ data: campuses }, { data: sessions }] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, name, campus_id').order('starts_on', { ascending: false }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Session rollover</h1>
        <p className="text-sm text-muted-foreground">
          Clone last session&apos;s sections, curriculum maps and teacher allocations into a new one. Enrolments and
          timetables are never cloned.
        </p>
      </div>
      <RolloverForm campuses={campuses ?? []} sessions={sessions ?? []} />
    </div>
  );
}
