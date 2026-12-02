import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { PageHeader } from '@/components/ui/page-header';
import { SubjectTeacherForm } from '../teachable-subjects/subject-teacher-form';

export default async function TimetableTeachersPage() {
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;

  const [{ data: staff }, { data: subjects }, { data: sections }, { data: allocations }] = await Promise.all([
    supabase.from('app_user').select('user_id, full_name').in('app_role', ['subject_teacher', 'class_teacher', 'head_of_department']).order('full_name'),
    supabase.from('subject').select('id, name_en').eq('is_active', true).order('name_en'),
    campusId
      ? supabase.from('class_section').select('id, name, class_level(name_en, ordinal)').eq('campus_id', campusId).eq('is_active', true)
      : Promise.resolve({ data: [] as never[] }),
    supabase.from('section_subject_teacher').select('id, section_id, subject_id, staff_id').is('effective_to', null),
  ]);

  const sectionOptions = (sections ?? [])
    .map((s) => {
      const cl = Array.isArray(s.class_level) ? s.class_level[0] : s.class_level;
      return { id: s.id, label: `${cl?.name_en ?? ''} ${s.name}`.trim(), ordinal: cl?.ordinal ?? 0 };
    })
    .sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
  const sectionLabel = new Map(sectionOptions.map((o) => [o.id, o.label]));
  const subjectLabel = new Map((subjects ?? []).map((x) => [x.id, x.name_en]));
  const teacherLabel = new Map((staff ?? []).map((x) => [x.user_id, x.full_name]));
  const rows = (allocations ?? [])
    .filter((a) => sectionLabel.has(a.section_id))
    .map((a) => ({
      id: a.id,
      section: sectionLabel.get(a.section_id) ?? '',
      subject: subjectLabel.get(a.subject_id) ?? '',
      teacher: (a.staff_id && teacherLabel.get(a.staff_id)) || '',
    }));

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="Teachers"
        description="Who teaches each subject in each class. The timetable puts that teacher in those periods. You can skip this and add teachers later."
      />
      {(subjects ?? []).length === 0 && (
        <p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          No subjects yet. Add them in{' '}
          <Link href="/academic-setup/curriculum" className="font-medium underline">
            Subjects &amp; Periods
          </Link>
          .
        </p>
      )}
      <SubjectTeacherForm
        sections={sectionOptions.map(({ id, label }) => ({ id, label }))}
        subjects={(subjects ?? []).map((x) => ({ id: x.id, label: x.name_en }))}
        teachers={(staff ?? []).map((x) => ({ id: x.user_id, label: x.full_name }))}
        rows={rows}
      />
    </div>
  );
}
