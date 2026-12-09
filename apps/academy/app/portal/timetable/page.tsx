import { NoChild } from '../no-child';
import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { SectionWeek, type WeekSlot } from '@/components/section-week';

export default async function PortalTimetablePage({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  const { section: sectionParam } = await searchParams;
  const supabase = await supabaseServer();

  // AC: a parent with multiple children gets a child selector, scoped to
  // only the signed-in guardian's own active enrolments (enrolment_parent_
  // read_own_children, FR-C11) — same pattern as /portal/homework.
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('section_id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active');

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

  const selectedSectionId = sectionParam ?? children[0]?.sectionId;

  // AC: only a Published timetable is ever visible to a parent —
  // timetable_slot_parent_read enforces that; superseded history is
  // filtered out here so a stale timetable never renders as current.
  const { data: rows } = selectedSectionId
    ? await supabase
        .from('v_section_timetable')
        .select('slot_id, weekday, period_no, subject_code, subject_name_en, subject_name_ur, teacher_name, room_code, version_status, version_validity')
        .eq('section_id', selectedSectionId)
        .eq('version_status', 'PUBLISHED')
    : { data: [] as never[] };

  const slots = (rows ?? []) as unknown as WeekSlot[];
  const { data: times } = selectedSectionId ? await supabase.rpc('section_week_times', { p_section_id: selectedSectionId }) : { data: [] };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Timetable</h2>
        <p className="text-sm text-muted-foreground">Your child&apos;s published weekly timetable.</p>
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
                  href={`/portal/timetable?section=${c.sectionId}`}
                  data-testid={`timetable-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    c.sectionId === selectedSectionId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {c.studentName} ({c.sectionLabel})
                </Link>
              ))}
            </div>
          )}

          {slots.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="timetable-empty">
              No published timetable yet for this section.
            </p>
          ) : (
            <SectionWeek slots={slots} times={times ?? []} cellTestId="portal-grid-cell" />
          )}
        </>
      )}
    </div>
  );
}
