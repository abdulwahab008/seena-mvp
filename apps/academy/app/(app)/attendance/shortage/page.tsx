import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CloseForm, RunButton } from './controls';
import { pickActiveCampus } from '@/lib/campus-context';
import { formatDatePk } from '@/lib/dates';
import { frameCampuses } from '@/lib/frame';
import { Pager, LatestOnly } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Attendance shortage warnings' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function ShortagePage({ searchParams }: { searchParams: Promise<{ days?: string; page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const minDays = Math.min(Math.max(Number(sp.days) || 3, 2), 30);
  const { data: campuses } = await frameCampuses();
  const campus = await pickActiveCampus(campuses);
  const { data: absentees } = campus ? await supabase.rpc('consecutive_absentees', { p_campus_id: campus.id, p_min_days: minDays }) : { data: [] };
  // Open warnings are paged, highest level first; the closed card shows the twenty most recent.
  const columns = 'id, level, pct_at_warning, raised_at, last_escalated_at, status, closed_reason, enrolment:enrolment_id(student:student_id(name_en, gr_number), class_section:section_id(name, class_level(name_en)))';
  const [{ rows: open, window }, { data: closedRows }] = await Promise.all([
    readPage((from, to) => supabase.from('attendance_shortage_warning').select(columns, { count: 'exact' }).eq('status', 'open').order('level', { ascending: false }).order('raised_at').order('id').range(from, to), sp.page),
    supabase.from('attendance_shortage_warning').select(columns).neq('status', 'open').order('closed_at', { ascending: false }).order('id').limit(20),
  ]);
  const closed = closedRows ?? [];

  const row = (w: (typeof open)[number]) => {
    const e = one(w.enrolment);
    const student = e ? one(e.student) : null;
    const section = e ? one(e.class_section) : null;
    const level = section ? one(section.class_level) : null;
    return { student, label: `${level?.name_en ?? ''} ${section?.name ?? ''}`.trim() };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Attendance shortage warnings</h1>
          <p className="text-sm text-muted-foreground">
            Evaluated every Saturday evening. A student below the campus minimum gets a level-1 warning, escalating to 2 and 3 at later weeks while still below; the parent is texted at each level and the Principal is told at level 3. Students with fewer than 20 recorded days are not evaluated.
          </p>
        </div>
        <RunButton />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Open warnings ({window.total})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm" data-testid="shortage-open">
          {open.length === 0 && <p className="text-muted-foreground">No student is below the threshold.</p>}
          {open.map((w) => {
            const r = row(w);
            return (
              <div key={w.id} className="space-y-2 border-b pb-3" data-testid="shortage-row">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.student?.name_en ?? 'Student'} · GR {r.student?.gr_number ?? '—'} · {r.label}
                  </span>
                  <span className="flex items-center gap-2">
                    {w.pct_at_warning}%
                    <Badge variant={w.level === 3 ? 'destructive' : 'outline'}>Level {w.level}</Badge>
                  </span>
                </div>
                <CloseForm warningId={w.id} />
              </div>
            );
          })}
          <Pager window={window} what="open warnings" hrefFor={(p) => listHref('/attendance/shortage', sp, { page: p > 1 ? String(p) : undefined })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Absent {minDays} or more school days in a row ({(absentees ?? []).length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm" data-testid="absentee-streaks">
          <form className="flex items-center gap-2 text-sm">
            <label htmlFor="days">Show runs of at least</label>
            <select id="days" name="days" defaultValue={String(minDays)} className="h-9 rounded-md border border-input bg-background px-2">
              {[2, 3, 5, 7, 10].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
            <button type="submit" className="rounded-md border px-3 py-1.5 hover:bg-muted">
              Apply
            </button>
          </form>
          {(absentees ?? []).length === 0 && <p className="text-muted-foreground">No student is on a run of absences that long.</p>}
          {(absentees ?? []).map((a) => (
            <div key={a.enrolment_id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" data-testid="absentee-row">
              <span className="font-medium">
                {a.student_name} · GR {a.gr_number} · {a.class_name}
              </span>
              <span className="flex items-center gap-2 text-muted-foreground">
                since {a.absent_since ? formatDatePk(a.absent_since) : '—'}
                {a.guardian_phone ? ` · ${a.guardian_phone}` : ''}
                <Badge variant={a.streak_days >= 5 ? 'destructive' : 'warning'}>{a.streak_days} days</Badge>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      {closed.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recently closed</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {closed.map((w) => (
              <div key={w.id} className="flex justify-between border-b py-1">
                <span>{row(w).student?.name_en ?? 'Student'}</span>
                <span className="text-muted-foreground">
                  {w.status} — {w.closed_reason}
                </span>
              </div>
            ))}
            <LatestOnly shown={closed.length} limit={20} what="closed warnings" />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
