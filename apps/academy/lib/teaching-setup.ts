import type { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';

type Section = { id: string; class_level_id: string };
type Plan = { class_level_id: string; subject_id: string };
type Assignment = { section_id: string; subject_id: string };

export function teachingCoverage(sections: Section[], subjects: Plan[], teachers: Assignment[]) {
  const levels = new Set(sections.map((s) => s.class_level_id));
  const planned = new Map<string, Set<string>>();
  for (const { class_level_id, subject_id } of subjects) {
    const ids = planned.get(class_level_id) ?? new Set<string>();
    ids.add(subject_id);
    planned.set(class_level_id, ids);
  }
  const covered = [...levels].filter((id) => planned.has(id)).length;
  const taught = new Set(teachers.map((t) => `${t.section_id}:${t.subject_id}`));
  let lessons = 0;
  let assigned = 0;
  for (const section of sections) {
    for (const subject of planned.get(section.class_level_id) ?? []) {
      lessons++;
      if (taught.has(`${section.id}:${subject}`)) assigned++;
    }
  }
  const subjectsDone = levels.size > 0 && covered === levels.size;
  return {
    subjectsDone,
    subjectDetail: `${covered} of ${levels.size} classes`,
    teachersDone: subjectsDone && assigned === lessons,
    teacherDetail: `${assigned} of ${lessons} class subjects have a teacher`,
  };
}

export function shiftCoverage(sections: { shift: string }[], defaults: { shift: string }[]) {
  const shifts = new Set(sections.map((s) => s.shift));
  const timed = new Set(defaults.map((b) => b.shift));
  const ready = [...shifts].filter((s) => timed.has(s)).length;
  return {
    timingsDone: shifts.size > 0 && ready === shifts.size,
    timingsDetail: `${ready} of ${shifts.size} shifts`,
  };
}

/** Both setup screens use the active classes and assignments in the selected campus and year. */
export async function loadTeachingSetup(db: Awaited<ReturnType<typeof supabaseServer>>, campus: string | null, year: string | null) {
  if (!campus || !year) return { sections: [], ...teachingCoverage([], [], []) };
  const [sections, subjects, teachers] = await Promise.all([
    allRows((from, to) =>
      db
        .from('class_section')
        .select('id, class_level_id, shift, home_room_id')
        .eq('campus_id', campus)
        .eq('session_id', year)
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) =>
      db
        .from('class_subject')
        .select('class_level_id, subject_id')
        .eq('campus_id', campus)
        .eq('session_id', year)
        .gt('weekly_periods', 0)
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) =>
      db
        .from('section_subject_teacher')
        .select('section_id, subject_id')
        .eq('campus_id', campus)
        .eq('session_id', year)
        .is('effective_to', null)
        .not('staff_id', 'is', null)
        .order('id')
        .range(from, to),
    ),
  ]);
  for (const result of [sections, subjects, teachers]) if (result.error) throw new Error(result.error.message);
  return { sections: sections.data, ...teachingCoverage(sections.data, subjects.data, teachers.data) };
}
