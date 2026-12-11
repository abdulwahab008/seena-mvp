import { NoChild } from '../no-child';
import { pickChild } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { SectionWeek, type Week, type WeekWords } from '@/components/section-week';
import { todayPk } from '@/lib/dates';
import { getLang } from '@/lib/i18n/server';
import { t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.timetable');

export default async function PortalTimetablePage({ searchParams }: { searchParams: Promise<{ section?: string; child?: string }> }) {
  const { section: sectionParam, child: childParam } = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();

  // AC: a parent with multiple children gets a child selector, scoped to
  // only the signed-in guardian's own active enrolments (enrolment_parent_
  // read_own_children, FR-C11) — same pattern as /portal/homework.
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('section_id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  type Child = { studentId: string; studentName: string; sectionId: string; sectionLabel: string };
  const children: Child[] = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return {
        studentId: student.id,
        studentName: student.name_en,
        sectionId: e.section_id,
        sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
      };
    })
    .filter((c): c is Child => !!c);

  // The child the address names, else the one chosen last on any portal page, else the first.
  // The address names the child as well as the section: two children of one family can sit in the
  // same section, and the section alone could not say which of them was tapped.
  const selectedChild = pickChild(children, {
    asked: childParam ?? sectionParam,
    askedId: (c) => (childParam ? c.studentId : c.sectionId),
    remembered: await rememberedChildId(),
    studentId: (c) => c.studentId,
  });
  const selectedSectionId = selectedChild?.sectionId;

  // This week as it runs: each day's lessons from the timetable in force that day, at that day's times.
  const { data } = selectedSectionId ? await supabase.rpc('section_week', { p_section_id: selectedSectionId, p_week_start: todayPk() }) : { data: null };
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
      <RememberChild studentId={selectedChild?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'timetable.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'timetable.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild />
      ) : (
        <>
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="timetable-child-selector">
              {children.map((c) => (
                <Link
                  key={c.studentId}
                  href={`/portal/timetable?section=${c.sectionId}&child=${c.studentId}`}
                  data-testid={`timetable-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    c.studentId === selectedChild?.studentId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {week.slots.length === 0 && week.holidays.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="timetable-empty">
              {t(lang, 'timetable.empty')}
            </p>
          ) : (
            <SectionWeek week={week} cellTestId="portal-grid-cell" words={words} />
          )}
        </>
      )}
    </div>
  );
}
