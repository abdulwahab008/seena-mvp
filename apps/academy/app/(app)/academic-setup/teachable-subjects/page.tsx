import { supabaseServer } from '@/lib/supabase/server';
import { CreateTeachableSubjectForm } from './create-teachable-subject-form';
import { TeachableSubjectList, type GrantRow } from './teachable-subject-list';
import { SubjectTeacherForm } from './subject-teacher-form';
import { pickActiveCampus } from '@/lib/campus-context';
import { TimetableJourney } from '../timetable-journey';

export default async function TeachableSubjectsPage({ searchParams }: { searchParams: Promise<{ journey?: string }> }) {
  const { journey } = await searchParams;
  const supabase = await supabaseServer();

  const { data: staff } = await supabase
    .from('app_user')
    .select('user_id, full_name')
    .in('app_role', ['subject_teacher', 'class_teacher', 'head_of_department'])
    .order('full_name');
  const { data: subjects } = await supabase.from('subject').select('id, code, name_en').eq('is_active', true).order('name_en');
  const { data: classLevels } = await supabase.from('class_level').select('id, code, name_en, ordinal').eq('is_active', true).order('ordinal');
  const { data: streams } = await supabase.from('stream').select('id, code, name_en').eq('is_active', true).order('code');

  const { data: grants } = await supabase
    .from('staff_teachable_subject')
    .select(
      'id, staff:staff_id(full_name), subject:subject_id(code, name_en), class_level_from:class_level_from_id(name_en), class_level_to:class_level_to_id(name_en), stream:stream_id(name_en)',
    )
    .order('created_at', { ascending: false });

  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;
  const { data: sections } = campusId
    ? await supabase
        .from('class_section')
        .select('id, name, class_level(name_en, ordinal)')
        .eq('campus_id', campusId)
        .eq('is_active', true)
    : { data: [] as never[] };
  const sectionOptions = (sections ?? [])
    .map((s) => {
      const cl = Array.isArray(s.class_level) ? s.class_level[0] : s.class_level;
      return { id: s.id, label: `${cl?.name_en ?? ''} ${s.name}`.trim(), ordinal: cl?.ordinal ?? 0 };
    })
    .sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
  const { data: allocations } = await supabase
    .from('section_subject_teacher')
    .select('id, section_id, subject_id, staff_id')
    .is('effective_to', null);
  const sectionLabel = new Map(sectionOptions.map((o) => [o.id, o.label]));
  const subjectLabel = new Map((subjects ?? []).map((x) => [x.id, x.name_en]));
  const teacherLabel = new Map((staff ?? []).map((x) => [x.user_id, x.full_name]));
  const allocationRows = (allocations ?? [])
    .filter((a) => sectionLabel.has(a.section_id))
    .map((a) => ({
      id: a.id,
      section: sectionLabel.get(a.section_id) ?? '',
      subject: subjectLabel.get(a.subject_id) ?? '',
      teacher: (a.staff_id && teacherLabel.get(a.staff_id)) || '',
    }));

  // In the timetable journey this is the step's whole point, so it comes first.
  const teachersForm = (
    <SubjectTeacherForm
      sections={sectionOptions.map(({ id, label }) => ({ id, label }))}
      subjects={(subjects ?? []).map((x) => ({ id: x.id, label: `${x.name_en} (${x.code})` }))}
      teachers={(staff ?? []).map((x) => ({ id: x.user_id, label: x.full_name }))}
      rows={allocationRows}
    />
  );

  return (
    <div className="space-y-6">
      {journey && <TimetableJourney step={3} />}
      <div>
        <h1 className="text-2xl font-semibold">Teachable Subjects</h1>
        <p className="text-sm text-muted-foreground">
          Which subjects and grades each teacher is approved to teach. The timetable builder blocks an
          out-of-scope assignment unless a Principal overrides it with a reason.
        </p>
      </div>
      {journey && teachersForm}
      <CreateTeachableSubjectForm staff={staff ?? []} subjects={subjects ?? []} classLevels={classLevels ?? []} streams={streams ?? []} />
      <TeachableSubjectList grants={(grants ?? []) as unknown as GrantRow[]} />
      {!journey && teachersForm}
    </div>
  );
}
