import { supabaseServer } from '@/lib/supabase/server';
import { TEACHING_ROLES, teachingStaff } from '@/lib/teaching-staff';
import { ClassesSectionsView } from './classes-sections-view';
import { pickActiveCampus } from '@/lib/campus-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AutoPlace } from './auto-place';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Classes & Sections' };

export const dynamic = 'force-dynamic';

export default async function ClassesSectionsPage() {
  const supabase = await supabaseServer();

  // 1. Fetch campus and active sessions
  const { data: campuses } = await supabase
    .from('campus')
    .select('id, name, code')
    .eq('status', 'active')
    .order('code');

  const campus = (await pickActiveCampus(campuses));

  const { data: sessions } = campus
    ? await supabase
        .from('academic_session')
        .select('id, name, is_current')
        .or(`campus_id.eq.${campus.id},campus_id.is.null`)
        .order('starts_on', { ascending: false })
    : { data: [] };

  const currentSession = sessions?.find((s) => s.is_current) ?? sessions?.[0];

  // 2. Fetch class levels in academic sequence
  const { data: classLevels } = await supabase
    .from('class_level')
    .select('id, name_en, name_ur, code, ordinal, last_period')
    .eq('is_active', true)
    .order('ordinal');

  // 3. Fetch active sections for this campus and session
  const { data: sections } = campus && currentSession
    ? await supabase
        .from('class_section')
        .select('id, name, capacity, medium, shift, home_room_id, is_active, class_level_id, campus_id, session_id')
        .eq('campus_id', campus.id)
        .eq('session_id', currentSession.id)
        .eq('is_active', true)
        .order('name')
    : { data: [] };

  // 4. Fetch enrolments to calculate occupancy per section
  //    Read in full: the API hands back 1,000 rows at a time, and a campus with more students than
  //    that used to show sections as emptier than they are and placed students as "unplaced".
  const { data: enrolments } = campus && currentSession
    ? await allRows((from, to) =>
        supabase
          .from('enrolment')
          .select('section_id, student_id')
          .eq('campus_id', campus.id)
          .eq('session_id', currentSession.id)
          .eq('status', 'active')
          .order('id')
          .range(from, to),
      )
    : { data: [] };

  const studentCountMap: Record<string, number> = {};
  (enrolments ?? []).forEach((e) => {
    if (e.section_id) {
      studentCountMap[e.section_id] = (studentCountMap[e.section_id] ?? 0) + 1;
    }
  });

  // 5. Fetch assigned class teachers
  const { data: classTeacherRows } = await supabase
    .from('section_class_teacher')
    .select('section_id, staff_id, effective_from')
    .is('effective_to', null);

  const teacherAssignmentMap: Record<string, string> = {};
  (classTeacherRows ?? []).forEach((row) => {
    if (row.staff_id) {
      teacherAssignmentMap[row.section_id] = row.staff_id;
    }
  });

  // This campus's own settings: when a class goes home, and classes it doesn't teach.
  const { data: campusClasses } = campus
    ? await supabase.from('campus_class_level').select('class_level_id, last_period, is_offered').eq('campus_id', campus.id)
    : { data: [] };
  const own = new Map((campusClasses ?? []).map((r) => [r.class_level_id, r]));
  const levels = (classLevels ?? []).map((cl) => ({ ...cl, last_period: own.has(cl.id) ? own.get(cl.id)!.last_period : cl.last_period }));

  const { data: rooms } = campus
    ? await supabase.from('room').select('id, code, name').eq('campus_id', campus.id).eq('is_active', true).order('code')
    : { data: [] };

  // 6. Fetch teaching staff for assignment dropdown
  const staffList = await teachingStaff(supabase);
  // A class teacher takes attendance, so only someone with a login can be one.
  const { data: noLogin } = await supabase.from('staff').select('login_role, also_teaches').is('user_id', null).eq('employment_status', 'active');
  const teachersWithoutLogin = (noLogin ?? []).filter((s) => !s.login_role || s.also_teaches || (TEACHING_ROLES as readonly string[]).includes(s.login_role)).length;

  const enrolled = new Set((enrolments ?? []).map((e) => e.student_id));
  const { data: activeStudents } = campus && currentSession
    ? await allRows((from, to) =>
        supabase.from('student').select('id, name_en, gr_number').eq('campus_id', campus.id).eq('status', 'active').is('deleted_at', null).order('name_en').order('id').range(from, to),
      )
    : { data: [] };
  const unplaced = (activeStudents ?? []).filter((s) => !enrolled.has(s.id));

  return (
    <div className="space-y-6">
      <ClassesSectionsView
        campus={campus ?? null}
        campuses={campuses ?? []}
        currentSession={currentSession ?? null}
        sessions={sessions ?? []}
        classLevels={levels.filter((cl) => own.get(cl.id)?.is_offered !== false)}
        hiddenClasses={levels.filter((cl) => own.get(cl.id)?.is_offered === false)}
        multiCampus={(campuses ?? []).length > 1}
        sections={sections ?? []}
        studentCountMap={studentCountMap}
        teacherAssignmentMap={teacherAssignmentMap}
        staffList={staffList}
        teachersWithoutLogin={teachersWithoutLogin}
        rooms={rooms ?? []}
      />
      {currentSession && unplaced.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Students not in a section this year ({unplaced.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <AutoPlace
              sessionId={currentSession.id}
              classes={(classLevels ?? []).map((c) => ({ id: c.id, name: c.name_en }))}
              students={unplaced.map((s) => ({ id: s.id, name: s.name_en, gr: s.gr_number }))}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
