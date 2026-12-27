import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { pickActiveCampus } from '@/lib/campus-context';
import { freeAt } from '@/lib/timetable-free';
import { dayName, lessonDays } from '@/lib/school-days';
import { PageHeader } from '@/components/ui/page-header';
import { PrintButton } from '@/components/print-button';
import { EmptyState } from '@/components/ui/empty-state';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameActor } from '@/lib/frame';

export const metadata = { title: 'Free teachers and rooms' };

export const dynamic = 'force-dynamic';

const TEACHING_ROLES = ['principal', 'vice_principal', 'head_of_department', 'class_teacher', 'subject_teacher'];

type Shift = 'MORNING' | 'AFTERNOON';

export default async function FreePeriodsPage({ searchParams }: { searchParams: Promise<{ day?: string; period?: string; shift?: string }> }) {
  const actor = await frameActor();
  if (!actor || ['parent', 'student'].includes(actor.role)) notFound();
  const sp = await searchParams;

  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, name, working_days').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);
  if (!campus) return <EmptyState title="No campus selected" description="Choose a campus from the switcher at the top." />;
  const days = lessonDays(campus.working_days);
  const day = days.includes(Number(sp.day)) ? Number(sp.day) : days[0]!;

  // Period N is a different clock time in each shift, so a period is picked within one shift's own day.
  const { data: sectionShifts } = await supabase.from('class_section').select('shift').eq('campus_id', campus.id).eq('is_active', true);
  const shifts = (['MORNING', 'AFTERNOON'] as Shift[]).filter((x) => (sectionShifts ?? []).some((r) => r.shift === x));
  const shift: Shift = shifts.find((x) => x === sp.shift) ?? shifts[0] ?? 'MORNING';
  const { data: templateId } = await supabase.rpc('resolve_bell_template_for_weekday', { p_campus_id: campus.id, p_shift: shift, p_weekday: day });
  const { data: dayPeriods } = templateId
    ? await supabase.from('bell_period').select('period_no, start_time, end_time').eq('bell_template_id', templateId).eq('kind', 'TEACHING').order('period_no')
    : { data: [] };
  const options = (dayPeriods ?? []).flatMap((p) => (p.period_no === null ? [] : [{ no: p.period_no, label: `${p.period_no} · ${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}` }]));
  if (options.length === 0) for (let n = 1; n <= 8; n++) options.push({ no: n, label: String(n) });
  const period = options.find((o) => o.no === Number(sp.period))?.no ?? options[0]!.no;

  const [{ data: busy }, { data: staffLinks }, { data: rooms }] = await Promise.all([
    supabase
      .from('timetable_slot')
      .select('staff_id, room_id, timetable_version!inner(status)')
      .eq('campus_id', campus.id)
      .eq('weekday', day)
      .eq('period_no', period)
      .eq('timetable_version.status', 'PUBLISHED')
      .eq('timetable_version.shift', shift),
    supabase.from('user_campus').select('user_id, app_user:user_id(full_name, app_role, status)').eq('campus_id', campus.id).eq('is_active', true),
    supabase.from('room').select('id, code, name, capacity').eq('campus_id', campus.id).eq('is_active', true).order('code'),
  ]);

  const teachers = (staffLinks ?? [])
    .map((l) => ({ id: l.user_id, user: one(l.app_user) }))
    .filter((t) => t.user && t.user.status === 'active' && TEACHING_ROLES.includes(t.user.app_role))
    .map((t) => ({ id: t.id, name: t.user!.full_name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const free = freeAt(teachers, rooms ?? [], busy ?? []);

  return (
    <>
      <PageHeader title="Free teachers and rooms" description="Who is not teaching, and which rooms are empty, in a given period of the published timetable." actions={<div className="print:hidden"><PrintButton /></div>} />
      <p className="mb-4 hidden font-medium print:block">
        {dayName(day)}, period {options.find((o) => o.no === period)!.label}
      </p>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2 text-sm print:hidden">
        <label className="space-y-1">
          <span className="block text-muted-foreground">Day</span>
          <select name="day" defaultValue={day} className="h-9 rounded-md border bg-background px-2">
            {days.map((d) => (
              <option key={d} value={d}>
                {dayName(d)}
              </option>
            ))}
          </select>
        </label>
        {shifts.length > 1 && (
          <label className="space-y-1">
            <span className="block text-muted-foreground">Shift</span>
            <select name="shift" defaultValue={shift} className="h-9 rounded-md border bg-background px-2">
              <option value="MORNING">Morning</option>
              <option value="AFTERNOON">Afternoon</option>
            </select>
          </label>
        )}
        <label className="space-y-1">
          <span className="block text-muted-foreground">Period</span>
          <select name="period" defaultValue={period} className="h-9 rounded-md border bg-background px-2">
            {options.map((o) => (
              <option key={o.no} value={o.no}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="h-9 rounded-md border px-3">
          Show
        </button>
        <AutoSubmit />
      </form>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Free teachers ({free.teachers.length} of {teachers.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm" data-testid="free-teachers">
              {free.teachers.map((t) => (
                <li key={t.id}>{t.name}</li>
              ))}
              {free.teachers.length === 0 && <li className="text-muted-foreground">Everyone is teaching.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Empty rooms ({free.rooms.length} of {(rooms ?? []).length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm" data-testid="free-rooms">
              {free.rooms.map((r) => (
                <li key={r.id}>
                  {r.code} · {r.name} · seats {r.capacity}
                </li>
              ))}
              {free.rooms.length === 0 && <li className="text-muted-foreground">Every room is in use.</li>}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
