import { supabaseServer } from '@/lib/supabase/server';
import { SectionWeek, type Week } from '@/components/section-week';
import { todayPk } from '@/lib/dates';
import { Clock } from 'lucide-react';

export const metadata = { title: 'Timetable' };

export default async function StudentTimetablePage() {
  const supabase = await supabaseServer();

  // Get student's enrolled section
  const { data: enrolment } = await supabase
    .from('enrolment')
    .select('id, section_id, class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true)
    .limit(1)
    .maybeSingle();

  const section = enrolment?.class_section
    ? (Array.isArray(enrolment.class_section) ? enrolment.class_section[0] : enrolment.class_section)
    : null;
  const level = section?.class_level
    ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level)
    : null;

  const { data } = enrolment?.section_id ? await supabase.rpc('section_week', { p_section_id: enrolment.section_id, p_week_start: todayPk() }) : { data: null };
  const week = (data ?? { slots: [], times: [], holidays: [] }) as unknown as Week;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Class Timetable</h2>
          <p className="text-sm text-muted-foreground">
            {level ? `${level.name_en} · ` : ''}{section ? `Section ${section.name}` : 'Enrolled Class'}
          </p>
        </div>
      </div>

      {week.slots.length === 0 && week.holidays.length === 0 ? (
        <div className="rounded-lg border bg-card p-12 text-center text-muted-foreground">
          <Clock className="mx-auto h-10 w-10 mb-3 opacity-40" />
          <p className="font-medium">No published timetable available yet.</p>
          <p className="text-xs mt-1">Please check back once the timetable is published by your school.</p>
        </div>
      ) : (
        <SectionWeek week={week} cellTestId="student-grid-cell" />
      )}
    </div>
  );
}
