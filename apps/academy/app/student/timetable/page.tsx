import { supabaseServer } from '@/lib/supabase/server';
import { SectionWeek, type Week, type WeekWords } from '@/components/section-week';
import { todayPk } from '@/lib/dates';
import { Clock } from 'lucide-react';
import { getLang } from '@/lib/i18n/server';
import { t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.timetable');

export default async function StudentTimetablePage() {
  const lang = await getLang();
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
  const words: WeekWords = {
    period: t(lang, 'timetable.period'),
    holiday: t(lang, 'timetable.holiday'),
    holidayNamed: (name) => t(lang, 'timetable.holidayNamed', { name }),
    free: t(lang, 'timetable.free'),
    day: (weekday) => tCode(lang, 'day', String(weekday % 7)),
    noPeriod: (day, period) => t(lang, 'timetable.noPeriod', { day, period: String(period) }),
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight">{t(lang, 'student.timetable.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {level ? `${level.name_en} · ` : ''}
            {section ? t(lang, 'student.timetable.section', { name: section.name }) : t(lang, 'student.timetable.yourClass')}
          </p>
        </div>
      </div>

      {week.slots.length === 0 && week.holidays.length === 0 ? (
        <div className="rounded-lg border bg-card p-12 text-center text-muted-foreground">
          <Clock className="mx-auto h-10 w-10 mb-3 opacity-40" />
          <p className="font-medium">{t(lang, 'student.timetable.empty')}</p>
          <p className="text-xs mt-1">{t(lang, 'student.timetable.emptyHint')}</p>
        </div>
      ) : (
        <SectionWeek week={week} cellTestId="student-grid-cell" words={words} />
      )}
    </div>
  );
}
