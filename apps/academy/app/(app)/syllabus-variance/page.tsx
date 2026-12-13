import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AckControl, ParentVisibilityToggle, RefreshButton } from './variance-controls';
import { pickActiveCampus } from '@/lib/campus-context';
import { allRows } from '@/lib/supabase/all-rows';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Syllabus variance' };

type SearchParams = { status?: string };
const LABEL: Record<string, string> = { behind: 'Behind', on_track: 'On track', no_plan: 'No plan' };

export default async function SyllabusVariancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const status = sp.status && sp.status in LABEL ? sp.status : '';
  const supabase = await supabaseServer();
  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;

  // Worst first: behind pairs by largest shortfall, then the rest.
  // One row for every subject of every section, so a large campus has more than the 1,000 rows the
  // API hands back at a time: both reads go through every page. (The second used to ask for "up to
  // 5,000" in one request and got 1,000, so the counts at the top stopped adding up.)
  const { data } = await allRows((from, to) => {
    let query = supabase
      .from('v_syllabus_variance')
      .select('section_id, subject_id, class_name, section_name, subject_name, expected_pct, actual_pct, variance_pct, classification, computed_at, ack_reason');
    if (campusId) query = query.eq('campus_id', campusId);
    if (status) query = query.eq('classification', status);
    return query.order('variance_pct', { ascending: true, nullsFirst: false }).order('section_id').order('subject_id').range(from, to);
  });
  const rows = data;

  const { data: all } = campusId
    ? await allRows((from, to) => supabase.from('v_syllabus_variance').select('classification, ack_reason').eq('campus_id', campusId).order('section_id').order('subject_id').range(from, to))
    : { data: [] };
  const count = (c: string) => (all ?? []).filter((r) => r.classification === c).length;
  const unacknowledged = (all ?? []).filter((r) => r.classification === 'behind' && !r.ack_reason).length;
  const { data: flag } = campusId ? await supabase.from('campus_feature_flag').select('enabled').eq('campus_id', campusId).eq('flag_key', 'parent_syllabus_visibility').maybeSingle() : { data: null };
  const parentVisible = flag?.enabled ?? false;
  const computedAt =rows[0]?.computed_at ? new Date(rows[0].computed_at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' }) : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Syllabus variance</h1>
        <p className="text-sm text-muted-foreground">
          Which class-subjects are behind their annual plan. Expected coverage counts every chapter whose target month has begun; behind means more than 5 points short. Rebuilt every day at 05:00.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span data-testid="count-behind">
          <Badge variant="destructive">{count('behind')}</Badge> behind ({unacknowledged} unacknowledged)
        </span>
        <span>
          <Badge variant="success">{count('on_track')}</Badge> on track
        </span>
        <span>
          <Badge variant="outline">{count('no_plan')}</Badge> no plan
        </span>
        {campusId && <RefreshButton campusId={campusId} />}
        {computedAt && <span className="text-xs text-muted-foreground">Computed {computedAt}</span>}
      </div>

      {campusId && <ParentVisibilityToggle campusId={campusId} enabled={parentVisible} />}

      <form method="get" className="flex items-end gap-3 text-sm">
        <label className="space-y-1">
          <span className="block text-muted-foreground">Show</span>
          <select name="status" defaultValue={status} className="h-9 rounded-md border bg-background px-2">
            <option value="">All</option>
            <option value="behind">Behind</option>
            <option value="on_track">On track</option>
            <option value="no_plan">No plan</option>
          </select>
        </label>
        <button type="submit" className="h-9 rounded-md border px-3">
          Filter
        </button>
        <AutoSubmit />
      </form>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Class-subject grid ({rows.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="variance-grid">
            <TableHeader>
              <TableRow>
                <TableHead>Class</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Expected</TableHead>
                <TableHead>Actual</TableHead>
                <TableHead>Variance</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-2 text-muted-foreground">
                    No syllabus pairs yet. Define a syllabus, then refresh.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={`${r.section_id}-${r.subject_id}`} data-testid="variance-row">
                  <TableCell>
                    {r.class_name} {r.section_name}
                  </TableCell>
                  <TableCell>{r.subject_name}</TableCell>
                  <TableCell>{r.expected_pct === null ? '—' : `${r.expected_pct}%`}</TableCell>
                  <TableCell>{r.actual_pct}%</TableCell>
                  <TableCell>{r.variance_pct === null ? '—' : r.variance_pct}</TableCell>
                  <TableCell>
                    <Badge variant={r.classification === 'behind' ? 'destructive' : r.classification === 'on_track' ? 'success' : 'outline'}>{LABEL[r.classification ?? ''] ?? r.classification}</Badge>
                  </TableCell>
                  <TableCell>{r.classification === 'behind' && <AckControl sectionId={r.section_id!} subjectId={r.subject_id!} reason={r.ack_reason} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
