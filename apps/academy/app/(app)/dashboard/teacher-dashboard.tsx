import Link from '@/components/app-link';
import { BadgeCheck, BookOpen, CalendarClock, CalendarDays, ClipboardList, GraduationCap, NotebookPen } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { todayPk, toPkDate } from '@/lib/dates';

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const sectionLabel = (s: { name: string; class_level: unknown } | null) =>
  s ? `${one(s.class_level as { name_en: string } | { name_en: string }[] | null)?.name_en ?? ''} ${s.name}`.trim() : '';

const QUICK = [
  { href: '/attendance/register', label: 'Mark attendance', icon: BadgeCheck },
  { href: '/homework', label: 'Set homework', icon: BookOpen },
  { href: '/lesson-plans', label: 'Lesson plans', icon: NotebookPen },
  { href: '/exams/marks', label: 'Enter marks', icon: GraduationCap },
  { href: '/my-timetable', label: 'My timetable', icon: CalendarClock },
  { href: '/leave', label: 'Apply for leave', icon: CalendarDays },
];

// A teacher's home: their own classes and what is due, instead of school-wide totals.
export async function TeacherDashboard({ userId }: { userId: string }) {
  const supabase = await supabaseServer();
  const today = todayPk();
  const weekAhead = toPkDate(new Date(Date.now() + 7 * 86400000));

  const [{ data: classTeacher }, { data: subjects }, { data: homework }] = await Promise.all([
    supabase
      .from('section_class_teacher')
      .select('section_id, class_section(name, class_level(name_en))')
      .eq('staff_id', userId)
      .is('effective_to', null),
    supabase
      .from('section_subject_teacher')
      .select('section_id, subject_id, class_section(name, class_level(name_en)), subject(name_en)')
      .eq('staff_id', userId)
      .is('effective_to', null),
    supabase.from('homework').select('id').eq('teacher_id', userId).gte('due_date', today).lte('due_date', weekAhead),
  ]);

  const registerIds = (classTeacher ?? []).map((r) => r.section_id);
  const { data: marked } = registerIds.length
    ? await supabase.from('attendance_day').select('section_id').eq('attendance_date', today).in('section_id', registerIds)
    : { data: [] };
  const markedIds = new Set((marked ?? []).map((m) => m.section_id));
  const unmarked = (classTeacher ?? []).filter((r) => !markedIds.has(r.section_id));

  const [{ data: week }, { data: holiday }] = await Promise.all([
    supabase.rpc('teacher_timetable', { p_staff_id: userId, p_week_start: today }),
    supabase.rpc('holidays_between', { p_from: today, p_to: today }),
  ]);
  const lessonsToday = (week ?? [])
    .filter((l) => l.occurs_on === today && l.start_time)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Your classes and what is due."
        actions={
          <Button asChild variant="outline">
            <Link href="/my-work">My attendance, periods and appraisal</Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Registers to mark today"
          value={unmarked.length}
          hint={registerIds.length ? `${registerIds.length - unmarked.length} of ${registerIds.length} done` : 'You are not a class teacher'}
          tone={unmarked.length ? 'warning' : 'success'}
          icon={BadgeCheck}
        />
        <Stat label="Subjects you teach" value={(subjects ?? []).length} hint="Section and subject pairs" icon={ClipboardList} />
        <Stat label="Homework due this week" value={(homework ?? []).length} hint="Set by you" icon={BookOpen} />
      </div>

      <Card data-testid="teacher-today">
        <CardHeader>
          <CardTitle className="text-base">Today</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {holiday?.[0] ? (
            <p className="text-muted-foreground">Holiday: {holiday[0].name}</p>
          ) : lessonsToday.length === 0 ? (
            <p className="text-muted-foreground">No lessons today.</p>
          ) : (
            lessonsToday.map((l) => (
              <p key={`${l.period_no}-${l.section_id}`} className={l.is_substitution ? 'text-foreground' : undefined}>
                <span className="tabular-nums text-muted-foreground">{l.start_time.slice(0, 5)}–{l.end_time.slice(0, 5)}</span> · {l.subject_name_en} · {l.class_level_name}{' '}
                {l.section_name}
                {l.room_code && ` · Room ${l.room_code}`}
                {l.is_substitution && ` · cover for ${l.absent_teacher_name}`}
              </p>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Quick actions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {QUICK.map((q) => (
            <Button key={q.href} asChild variant="outline" size="sm">
              <Link href={q.href}>
                <q.icon className="h-4 w-4" />
                {q.label}
              </Link>
            </Button>
          ))}
        </CardContent>
      </Card>

      <Card data-testid="teacher-classes">
        <CardHeader>
          <CardTitle className="text-base">My classes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {(classTeacher ?? []).length === 0 && (subjects ?? []).length === 0 ? (
            <p className="text-muted-foreground">No classes are assigned to you yet. Ask the principal to add you as a class or subject teacher.</p>
          ) : (
            <>
              {(classTeacher ?? []).map((r) => (
                <p key={`ct-${r.section_id}`}>
                  {sectionLabel(one(r.class_section))} · class teacher
                  <Link
                    href={`/attendance/register?section=${r.section_id}`}
                    className="ms-2 text-primary underline"
                    data-testid={`teacher-register-link-${r.section_id}`}
                  >
                    {markedIds.has(r.section_id) ? 'open today’s register' : 'mark today’s register'}
                  </Link>
                </p>
              ))}
              {(subjects ?? []).map((r, i) => (
                <p key={`st-${i}`}>
                  {sectionLabel(one(r.class_section))} · {one(r.subject)?.name_en}
                  {/* Opens the mark sheet for this class and subject, with nothing left to choose. */}
                  <Link
                    href={`/exams/marks?section=${r.section_id}&subject=${r.subject_id}`}
                    className="ms-2 text-primary underline"
                    data-testid={`teacher-marks-link-${r.section_id}-${r.subject_id}`}
                  >
                    enter marks
                  </Link>
                  {/* And the homework form on this class and subject, with the caret in Title. */}
                  <Link
                    href={`/homework?section=${r.section_id}&subject=${r.subject_id}`}
                    className="ms-2 text-primary underline"
                    data-testid={`teacher-homework-link-${r.section_id}-${r.subject_id}`}
                  >
                    set homework
                  </Link>
                </p>
              ))}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
