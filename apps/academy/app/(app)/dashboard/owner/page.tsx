import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { formatPct, formatPkrCompact } from '@/lib/format-money';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimePk } from '@/lib/dates';

export const metadata = { title: 'School KPIs' };

export default async function OwnerDashboardPage() {
  const supabase = await supabaseServer();
  const [kpiRes, defRes, freshRes] = await Promise.all([
    supabase.from('v_owner_kpi').select('*').order('campus_name'),
    supabase.from('metric_definition').select('metric_key, display_name, numerator_desc, denominator_desc, note'),
    supabase.rpc('agg_freshness').maybeSingle(),
  ]);
  const rows = kpiRes.data ?? [];
  const defs = defRes.data ?? [];
  const fresh = freshRes.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">School KPIs</h1>
        <p className="text-sm text-muted-foreground">Fees billed and collected, money still owed, staff cost and attendance for each campus this month. Updated every night.</p>
      </div>

      {fresh?.is_stale && rows.length > 0 && (
        <div role="alert" className="rounded-md border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="stale-banner">
          This data is more than 26 hours old — the last nightly refresh did not complete.
          {fresh.last_failure_at ? ` Last failure: ${formatDateTimePk(fresh.last_failure_at)}.` : ''}
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState title="No campus data yet" description="These figures are worked out every night, so a new school sees them from tomorrow. Live numbers for today are on the Dashboard and Fee collection pages." />
      ) : (
        <div className="overflow-x-auto rounded-md border" data-testid="owner-kpi-table">
          <Table className="min-w-[960px]">
            <TableHeader>
              <TableRow>
                <TableHead>Campus</TableHead>
                <TableHead>Billed</TableHead>
                <TableHead>Collected</TableHead>
                <TableHead>Collection</TableHead>
                <TableHead>Outstanding</TableHead>
                <TableHead>0–30</TableHead>
                <TableHead>31–60</TableHead>
                <TableHead>60+</TableHead>
                <TableHead>Staff cost ratio</TableHead>
                <TableHead>Attendance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.campus_id} data-testid="owner-kpi-row">
                  <TableCell className="font-medium">{r.campus_name}</TableCell>
                  <TableCell>{formatPkrCompact(Number(r.billed_paisa ?? 0))}</TableCell>
                  <TableCell>{formatPkrCompact(Number(r.collected_paisa ?? 0))}</TableCell>
                  <TableCell data-testid="collection-pct">{formatPct(r.collection_pct === null ? null : Number(r.collection_pct))}</TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/outstanding?campus=${r.campus_id}`} className="underline" data-testid="drill-outstanding">
                      {formatPkrCompact(Number(r.outstanding_paisa ?? 0))}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/outstanding?campus=${r.campus_id}&bucket=0_30`} className="underline">
                      {formatPkrCompact(Number(r.outstanding_0_30_paisa ?? 0))}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/outstanding?campus=${r.campus_id}&bucket=31_60`} className="underline">
                      {formatPkrCompact(Number(r.outstanding_31_60_paisa ?? 0))}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/outstanding?campus=${r.campus_id}&bucket=60_plus`} className="underline">
                      {formatPkrCompact(Number(r.outstanding_60plus_paisa ?? 0))}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/staff_cost?campus=${r.campus_id}`} className="underline">
                      {r.staff_cost_ratio === null ? '—' : `${(Number(r.staff_cost_ratio) * 100).toFixed(1)}%`}
                    </Link>{' '}
                    {!r.payroll_locked && r.payroll_status && r.payroll_status !== 'none' && <Badge variant="warning">payroll not locked</Badge>}
                  </TableCell>
                  <TableCell>
                    <Link href={`/dashboard/drilldown/absentees?campus=${r.campus_id}`} className="underline">
                      {formatPct(r.attendance_pct === null ? null : Number(r.attendance_pct))}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">How these are calculated</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm" data-testid="metric-definitions">
          {defs.map((d) => (
            <p key={d.metric_key}>
              <strong>{d.display_name}</strong> = {d.numerator_desc}
              {d.denominator_desc !== 'n/a' ? ` ÷ ${d.denominator_desc}` : ''}. {d.note}
            </p>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
