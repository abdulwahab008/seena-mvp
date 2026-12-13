import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { allRowsFor } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { CreateHomeworkForm } from './create-homework-form';
import { HomeworkList } from './homework-list';
import { SectionLoadCalendar } from './section-load-calendar';
import { todayPk } from '@/lib/dates';
import { pickActiveCampus } from '@/lib/campus-context';
import { frameCampuses, frameRole } from '@/lib/frame';

export const metadata = { title: 'Homework' };

const ADMIN_ROLES = ['super_admin', 'owner', 'principal'];

// Audit UX-03. ?section=…&subject=… opens the form on that class and subject (the teacher
// dashboard's "set homework" link), and the load calendar on the same section.
export default async function HomeworkPage({ searchParams }: { searchParams: Promise<{ loadSection?: string; section?: string; subject?: string; page?: string }> }) {
  const sp = await searchParams;
  const { loadSection, section: linkSection, subject: linkSubject } = sp;
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: appUser } = await frameRole();
  const isAdmin = !!appUser && ADMIN_ROLES.includes(appUser.app_role);

  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;

  type Assignment = { sectionId: string; sectionLabel: string; subjectId: string; subjectLabel: string };
  let assignments: Assignment[] = [];

  if (campusId) {
    if (isAdmin) {
      // Only the subjects the curriculum maps to each section's class, not every subject for every section.
      const [{ data: sections }, { data: mapped }] = await Promise.all([
        supabase
          .from('class_section')
          .select('id, name, class_level_id, session_id, class_level(name_en, ordinal)')
          .eq('campus_id', campusId)
          .eq('is_active', true),
        supabase.from('class_subject').select('class_level_id, session_id, subject:subject_id(id, name_en, is_active)').eq('campus_id', campusId),
      ]);
      const ordered = [...(sections ?? [])].sort((a, b) => {
        const la = Array.isArray(a.class_level) ? a.class_level[0] : a.class_level;
        const lb = Array.isArray(b.class_level) ? b.class_level[0] : b.class_level;
        return (la?.ordinal ?? 0) - (lb?.ordinal ?? 0) || a.name.localeCompare(b.name);
      });
      assignments = ordered.flatMap((s) => {
        const level = Array.isArray(s.class_level) ? s.class_level[0] : s.class_level;
        return (mapped ?? []).flatMap((m) => {
          const subj = Array.isArray(m.subject) ? m.subject[0] : m.subject;
          if (m.class_level_id !== s.class_level_id || m.session_id !== s.session_id || !subj?.is_active) return [];
          return [{ sectionId: s.id, sectionLabel: `${level?.name_en ?? ''} · ${s.name}`, subjectId: subj.id, subjectLabel: subj.name_en }];
        });
      });
    } else {
      // Listed for convenience only — create_homework()'s own validity @>
      // p_assigned_date check is the real, re-validated authorisation
      // boundary, so this list doesn't need to duplicate its date-range
      // logic (a teacher whose assignment lapsed sees a stale option that
      // the RPC would still correctly reject).
      const { data } = await supabase
        .from('section_subject_teacher')
        .select('section_id, subject_id, class_section(name, class_level(name_en)), subject(name_en)')
        .eq('staff_id', user!.id);
      assignments = (data ?? [])
        .map((r) => {
          const section = Array.isArray(r.class_section) ? r.class_section[0] : r.class_section;
          const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
          const subject = Array.isArray(r.subject) ? r.subject[0] : r.subject;
          if (!section || !subject) return null;
          return {
            sectionId: r.section_id,
            sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
            subjectId: r.subject_id,
            subjectLabel: subject.name_en,
          };
        })
        .filter((a): a is Assignment => !!a);
    }
  }

  // Every piece of homework of the campus, 50 to a page (audit UX-07). The latest 50 used to be
  // read, which on a busy campus is a day or two, so older homework still to be marked was gone.
  const { rows: homeworkRows, window } = campusId
    ? await readPage(
        (from, to) =>
          supabase
            .from('homework')
            .select('id, title, status, teacher_id, max_score, assigned_date, due_date, class_section:section_id(name, class_level(name_en)), subject:subject_id(name_en)', { count: 'exact' })
            .eq('campus_id', campusId)
            .order('due_date', { ascending: false })
            .order('id')
            .range(from, to),
        sp.page,
      )
    : { rows: [], window: null };

  const homeworkIds = homeworkRows.map((h) => h.id);
  // Read in full, a batch of ids at a time. Fifty pieces of homework for a class of 35 is already
  // more than 1,000 submissions, so the later ones used to be missing; and the files were asked for
  // with every submission id in one address, which the gateway refuses once there are a few hundred.
  const { data: submissionRows } = await allRowsFor(homeworkIds, (ids, from, to) =>
    supabase
      .from('homework_submission')
      .select('id, homework_id, version, status, submission_text, is_late, late_by_minutes, feedback_code, feedback_remark, score, enrolment:enrolment_id(student:student_id(name_en))')
      .in('homework_id', ids)
      .order('submitted_at')
      .order('id')
      .range(from, to),
  );
  const submissionIds = submissionRows.map((r) => r.id);
  const { data: submissionFiles } = await allRowsFor(submissionIds, (ids, from, to) =>
    supabase.from('homework_submission_file').select('id, submission_id, version, original_filename').in('submission_id', ids).order('id').range(from, to),
  );
  const { data: attachmentRows } = await allRowsFor(homeworkIds, (ids, from, to) =>
    supabase.from('homework_attachment').select('id, homework_id, original_filename, size_bytes').in('homework_id', ids).order('created_at').order('id').range(from, to),
  );

  // AC2: a 14-day per-section load calendar — deduped from `assignments`
  // since a teacher may have several subjects in the same section.
  const loadSections = Array.from(new Map(assignments.map((a) => [a.sectionId, a.sectionLabel])).entries()).map(([sectionId, sectionLabel]) => ({
    sectionId,
    sectionLabel,
  }));
  // A link's choice counts only when it is one of this person's own class and subject pairs.
  const linked = assignments.find((a) => a.sectionId === linkSection && (!linkSubject || a.subjectId === linkSubject)) ?? null;
  const selectedLoadSectionId = loadSection ?? linked?.sectionId ?? loadSections[0]?.sectionId ?? null;
  const todayIso = todayPk();
  const { data: loadRows } = selectedLoadSectionId
    ? await supabase
        .from('v_section_homework_load')
        .select('due_date, assignment_count, total_minutes')
        .eq('section_id', selectedLoadSectionId)
        .gte('due_date', todayIso)
        .order('due_date')
    : { data: [] as never[] };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Homework</h1>
        <p className="text-sm text-muted-foreground">Publish a homework assignment to a section you teach.</p>
      </div>
      {!campusId ? (
        <p className="text-sm text-muted-foreground">No active campus found.</p>
      ) : assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {isAdmin ? (
            <>
              No subjects are mapped to classes yet.{' '}
              <Link href="/academic-setup/curriculum" className="underline">
                Map them in Curriculum
              </Link>
              .
            </>
          ) : (
            'No section/subject is assigned to you as a subject teacher.'
          )}
        </p>
      ) : (
        <CreateHomeworkForm assignments={assignments} initial={linked ? { sectionId: linked.sectionId, subjectId: linked.subjectId } : undefined} />
      )}
      <HomeworkList
        rows={homeworkRows.map((h) => {
          const mine = h.teacher_id === user!.id || isAdmin;
          const section = Array.isArray(h.class_section) ? h.class_section[0] : h.class_section;
          const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
          const subject = Array.isArray(h.subject) ? h.subject[0] : h.subject;
          return {
            id: h.id,
            title: h.title,
            status: h.status,
            assignedDate: h.assigned_date,
            dueDate: h.due_date,
            sectionLabel: `${level?.name_en ?? ''} · ${section?.name ?? ''}`,
            subjectLabel: subject?.name_en ?? '',
            canEdit: mine,
            maxScore: h.max_score === null ? null : Number(h.max_score),
            submissions: (submissionRows ?? [])
              .filter((r) => r.homework_id === h.id)
              .map((r) => {
                const enrol = Array.isArray(r.enrolment) ? r.enrolment[0] : r.enrolment;
                const student = enrol ? (Array.isArray(enrol.student) ? enrol.student[0] : enrol.student) : null;
                return {
                  id: r.id,
                  studentName: student?.name_en ?? 'Student',
                  status: r.status,
                  isLate: r.is_late,
                  lateBy: r.late_by_minutes,
                  text: r.submission_text,
                  feedbackCode: r.feedback_code,
                  feedbackRemark: r.feedback_remark,
                  score: r.score === null ? null : Number(r.score),
                  files: (submissionFiles ?? []).filter((f) => f.submission_id === r.id && f.version === r.version).map((f) => ({ id: f.id, name: f.original_filename })),
                };
              }),
            attachments: (attachmentRows ?? []).filter((a) => a.homework_id === h.id).map((a) => ({ id: a.id, name: a.original_filename, sizeBytes: Number(a.size_bytes) })),
          };
        })}
      />
      {window && <Pager window={window} hrefFor={(page) => listHref('/homework', sp, { page: page > 1 ? String(page) : undefined })} what="homework" />}
      {loadSections.length > 0 && selectedLoadSectionId && (
        <SectionLoadCalendar
          sections={loadSections}
          selectedSectionId={selectedLoadSectionId}
          rows={(loadRows ?? []) as { due_date: string; assignment_count: number; total_minutes: number }[]}
        />
      )}
    </div>
  );
}
