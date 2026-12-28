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

  // Ask the register itself. Each section may belong to a different campus or school year.
  const sections = classTeacher ?? [];
  const [registers, { data: week }, { data: holiday }] = await Promise.all([
    Promise.all(sections.map(async r => {
      const { data, error } = await supabase.rpc('register_day_info', { p_section_id: r.section_id, p_date: today });
      const day = data as { holiday: string | null; weekly_off: boolean; outside_session: boolean; future: boolean; can_mark: boolean; marked_count: number } | null;
      if (error || !day) return 'Calendar unavailable';
      if (day.holiday) return 'Holiday · ' + day.holiday;
      if (day.weekly_off) return 'School closed today';
      if (day.outside_session || day.future) return 'Outside the school year';
      if (!day.can_mark) return 'No register assigned today';
      return day.marked_count ? 'done' : 'due';
    })),
    supabase.rpc('teacher_timetable', { p_staff_id: userId, p_week_start: today }),
    supabase.rpc('holidays_between', { p_from: today, p_to: today }),
  ]);
  const due = registers.filter(status => status === 'due').length;
  const done = registers.filter(status => status === 'done').length;
  const unavailable = registers.includes('Calendar unavailable');
  const registerHint = unavailable ? 'Some calendars could not be checked' : due + done > 0
    ? `${done} of ${due + done} done` : sections.length ? 'No registers due today' : 'You are not a class teacher';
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
          value={unavailable && !due ? '—' : due}
          hint={registerHint}
          tone={due || unavailable ? 'warning' : 'success'}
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
          {QUICK.filter(q => q.href !== '/attendance/register' || due > 0).map((q) => (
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
              {sections.map((r, i) => (
                <p key={`ct-${r.section_id}`}>
                  {sectionLabel(one(r.class_section))} · class teacher
                  {registers[i] !== 'due' && registers[i] !== 'done' ? (
                    <span className="ms-2 text-muted-foreground" data-testid="teacher-register-unavailable">{registers[i]}</span>
                  ) : <Link
                    href={`/attendance/register?section=${r.section_id}`}
                    className="ms-2 text-primary underline"
                    data-testid={`teacher-register-link-${r.section_id}`}
                  >
                    {registers[i] === 'done' ? 'open today’s register' : 'mark today’s register'}
                  </Link>}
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
