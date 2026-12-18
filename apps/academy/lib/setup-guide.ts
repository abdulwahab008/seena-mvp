import type { supabaseServer } from '@/lib/supabase/server';
import { TEACHING_ROLES } from '@/lib/teaching-staff';

type Db = Awaited<ReturnType<typeof supabaseServer>>;

export type SetupStep = {
  key: string;
  title: string;
  why: string;
  href: string;
  done: boolean;
  /** Optional steps are shown but don't hold setup back. */
  optional?: boolean;
  /** Steps with nothing in the data to check are confirmed with one click (an onboarding_progress key). */
  confirmKey?: 'campus_details' | 'academic_session';
  /** A second way to do the step, offered beside the first: bringing a whole list from a file. */
  also?: { href: string; label: string };
};

export type SetupPart = { title: string; steps: SetupStep[] };

/**
 * The whole school setup, in the order it has to be done. Each step ticks itself from the school's
 * data, except the two that are only a check of what registration already filled in.
 */
export async function loadSetupGuide(supabase: Db, campusId: string | null, sessionId: string | null): Promise<SetupPart[]> {
  const n = (r: { count: number | null }) => r.count ?? 0;
  const onCampus = <T extends { eq: (c: string, v: string) => T }>(q: T) => (campusId ? q.eq('campus_id', campusId) : q);

  const [
    progress, logo, sections, bells, rooms, departments, staff, noLogin, subjects, teachers, classTeachers, timetable,
    fees, counter, students, terms, grading, tc, signing, sms,
  ] = await Promise.all([
    supabase.from('onboarding_progress').select('step_key, status'),
    supabase.from('branding_asset').select('id', { count: 'exact', head: true }).eq('asset_type', 'logo').eq('is_current', true),
    sessionId
      ? onCampus(supabase.from('class_section').select('id').eq('is_active', true).eq('session_id', sessionId))
      : Promise.resolve({ data: [] as { id: string }[] }),
    onCampus(supabase.from('bell_template').select('id', { count: 'exact', head: true }).eq('is_default', true)),
    onCampus(supabase.from('room').select('id', { count: 'exact', head: true })),
    supabase.from('department').select('id', { count: 'exact', head: true }),
    supabase.from('staff').select('id', { count: 'exact', head: true }).eq('employment_status', 'active'),
    supabase.from('staff').select('login_role, also_teaches').is('user_id', null).eq('employment_status', 'active'),
    onCampus(supabase.from('class_subject').select('id', { count: 'exact', head: true })),
    supabase.from('section_subject_teacher').select('id', { count: 'exact', head: true }).is('effective_to', null),
    supabase.from('section_class_teacher').select('section_id').is('effective_to', null),
    onCampus(supabase.from('timetable_version').select('id', { count: 'exact', head: true }).eq('status', 'PUBLISHED')),
    onCampus(supabase.from('fee_structure').select('id', { count: 'exact', head: true }).eq('status', 'published')),
    onCampus(supabase.from('cash_counter').select('id', { count: 'exact', head: true }).eq('is_active', true)),
    onCampus(supabase.from('student').select('id', { count: 'exact', head: true }).is('deleted_at', null)),
    onCampus(supabase.from('exam_term').select('id', { count: 'exact', head: true }).eq('status', 'active')),
    supabase.from('grading_scheme').select('id', { count: 'exact', head: true }).eq('status', 'active'),
    supabase.from('certificate_template').select('id', { count: 'exact', head: true }).eq('certificate_type', 'transfer').eq('status', 'active'),
    onCampus(supabase.from('signing_identity').select('id', { count: 'exact', head: true }).is('valid_to', null)),
    supabase.rpc('sms_gateway_settings'),
  ]);

  const confirmed = (k: string) => (progress.data ?? []).some((r) => r.step_key === k && r.status !== 'pending');
  const sectionIds = (sections.data ?? []).map((s) => s.id);
  const withClassTeacher = new Set((classTeachers.data ?? []).map((r) => r.section_id));
  const teachersWithoutLogin = (noLogin.data ?? []).filter(
    (s) => !s.login_role || s.also_teaches || (TEACHING_ROLES as readonly string[]).includes(s.login_role),
  ).length;

  return [
    {
      title: 'Your school',
      steps: [
        { key: 'school', title: 'Check your school name and address', why: 'They print on fee slips, report cards and certificates.', href: '/campuses', done: confirmed('campus_details'), confirmKey: 'campus_details' },
        { key: 'year', title: 'Check the school year dates', why: 'Attendance, fees and exams all belong to a school year.', href: '/sessions', done: confirmed('academic_session'), confirmKey: 'academic_session' },
        { key: 'logo', title: 'Add your logo', why: 'It shows on every printout and on the parent app.', href: '/branding', done: n(logo) > 0, optional: true },
      ],
    },
    {
      title: 'Classes',
      steps: [
        { key: 'classes', title: 'Add your classes and sections', why: 'For example Class 1 A and Class 1 B. Everything else hangs off these.', href: '/academic-setup/classes-sections', done: sectionIds.length > 0 },
        { key: 'timings', title: 'Set the school timings', why: 'When each period starts and ends, and the breaks.', href: '/academic-setup/bell-templates', done: n(bells) > 0 },
        { key: 'rooms', title: 'Add your rooms', why: 'Classrooms and labs, so the timetable can give each class a room.', href: '/academic-setup/rooms', done: n(rooms) > 0, optional: true },
      ],
    },
    {
      title: 'Staff',
      steps: [
        { key: 'departments', title: 'Add departments', why: 'For example Science, Languages, Admin. Teachers can be in more than one.', href: '/staff/departments', done: n(departments) > 0 },
        { key: 'staff', title: 'Add your staff', why: 'One by one, or all at once from an Excel file.', href: '/staff', done: n(staff) > 0, also: { href: '/staff/import', label: 'Bring from Excel' } },
        { key: 'logins', title: 'Give teachers a login', why: 'A teacher needs a login to mark attendance and be given classes.', href: '/staff/logins', done: n(staff) > 0 && teachersWithoutLogin === 0 },
      ],
    },
    {
      title: 'Teaching',
      steps: [
        { key: 'subjects', title: 'Choose subjects and periods for each class', why: 'How many periods a week each class has of each subject.', href: '/academic-setup/curriculum', done: n(subjects) > 0 },
        { key: 'subject-teachers', title: 'Choose who teaches what', why: 'A teacher for each subject in each section.', href: '/academic-setup/timetable-teachers', done: n(teachers) > 0 },
        { key: 'class-teachers', title: 'Give each section a class teacher', why: 'The class teacher marks the daily attendance.', href: '/academic-setup/classes-sections', done: sectionIds.length > 0 && sectionIds.every((id) => withClassTeacher.has(id)) },
        { key: 'timetable', title: 'Make and publish the timetable', why: 'Auto-fill does most of it. Teachers see it once it is published.', href: '/academic-setup/timetable', done: n(timetable) > 0 },
      ],
    },
    {
      title: 'Students and fees',
      steps: [
        { key: 'fees', title: 'Set your fees', why: 'What you charge for each class: tuition, admission, exams and more.', href: '/fees/structure', done: n(fees) > 0 },
        { key: 'counter', title: 'Open a cash counter', why: 'Needed to take fees in cash at the school.', href: '/fees/counter', done: n(counter) > 0 },
        { key: 'students', title: 'Add your students', why: 'Admit them one by one, or bring them all from an Excel file.', href: '/students', done: n(students) > 0, also: { href: '/students/import', label: 'Bring from Excel' } },
      ],
    },
    {
      title: 'Later, when you need them',
      steps: [
        { key: 'exam-term', title: 'Start an exam term', why: 'Needed before teachers can enter marks.', href: '/exams/terms', done: n(terms) > 0, optional: true },
        { key: 'grading', title: 'Set a grading scale', why: 'Turns marks into grades on report cards.', href: '/exams/grading', done: n(grading) > 0, optional: true },
        { key: 'certificates', title: 'Set up certificates', why: 'The leaving certificate layout and who signs it.', href: '/certificates/templates', done: n(tc) > 0 && n(signing) > 0, optional: true },
        { key: 'sms', title: 'Connect SMS', why: 'Absence alerts, fee reminders and notices to parents.', href: '/communication/sms-gateway', done: (sms.data ?? []).some((g) => g.is_active && g.has_key), optional: true },
      ],
    },
  ];
}

export const requiredSteps = (parts: SetupPart[]) => parts.flatMap((p) => p.steps).filter((s) => !s.optional);
