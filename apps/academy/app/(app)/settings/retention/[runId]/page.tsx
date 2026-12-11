import { notFound } from 'next/navigation';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ApproveListButton, CancelListForm } from '../purge-controls';
import { CATEGORY, RUN_STATE, actionLabel, fmtDate, isPast, reasonLabel } from '../run-labels';

export const metadata = { title: 'Retention run' };

// Audit HR-03: the list an owner reads before anything is removed. What would go, by kind and by
// student; what is kept and why; and the two decisions, approve or cancel.

const SHOWN = 500;

export default async function RetentionRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(runId)) notFound();
  const supabase = await supabaseServer();
  const { data: run } = await supabase
    .from('retention_purge_run')
    .select('id, as_of, dry_run, status, candidates_count, purged_count, exempted_count, skipped_count, started_at, expires_at, approved_at, cancelled_at, cancel_reason, finished_at')
    .eq('id', runId)
    .maybeSingle();
  if (!run) notFound();

  const [{ data: summary }, { data: students }, { data: me }] = await Promise.all([
    supabase.rpc('retention_run_summary', { p_run_id: runId }),
    supabase.rpc('retention_run_students', { p_run_id: runId, p_limit: SHOWN }),
    supabase.auth.getUser(),
  ]);
  const { data: profile } = await supabase.from('app_user').select('app_role').eq('user_id', me.user?.id ?? '').maybeSingle();
  const canManage = profile?.app_role === 'super_admin' || profile?.app_role === 'owner';

  const rows = summary ?? [];
  const toRemove = rows.filter((r) => r.action_taken === 'pending').reduce((n, r) => n + r.items, 0);
  const state = RUN_STATE[run.status] ?? { label: run.status, variant: 'outline' as const };
  const awaiting = !run.dry_run && run.status === 'awaiting_approval';
  const approved = !run.dry_run && run.status === 'running';
  const lapsed = awaiting && isPast(run.expires_at);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link href="/settings/retention" className="text-sm text-primary underline-offset-4 hover:underline">
          ← Data retention
        </Link>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
          {run.dry_run ? 'Dry run' : 'Purge list'} of {run.as_of}
          <Badge variant={state.variant} data-testid="run-state" data-status={run.status}>
            {run.dry_run && run.status === 'done' ? 'listed, nothing changed' : state.label}
          </Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          {run.candidates_count} listed · {run.purged_count} removed · {run.exempted_count} kept
          {run.skipped_count > 0 ? ` · ${run.skipped_count} not removed` : ''}
        </p>
      </div>

      {awaiting && !lapsed && (
        <Alert variant="warning" title="Nothing has been removed">
          <p>
            Read the list below. If it is right, approve it and the nightly job (03:30) removes what is still due at that moment. If a student on it should be kept, place a legal hold on the Data
            retention page first. Without approval this list lapses on {fmtDate(run.expires_at)}.
          </p>
        </Alert>
      )}
      {lapsed && (
        <Alert variant="info" title="This list has lapsed">
          <p>It was not approved within 21 days, so it can no longer be approved. Prepare a new one from the Data retention page.</p>
        </Alert>
      )}
      {approved && (
        <Alert variant="info" title={`Approved on ${fmtDate(run.approved_at)}`}>
          <p>The nightly job (03:30) carries this list out, in batches. Each item is checked again first: a student who came back or was put on hold is left alone. You can still stop the list.</p>
        </Alert>
      )}
      {run.status === 'cancelled' && run.cancel_reason && (
        <Alert variant="info" title={`Cancelled on ${fmtDate(run.cancelled_at)}`}>
          <p>{run.cancel_reason}</p>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">By kind of record</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing was due.</p>
          ) : (
            <Table data-testid="run-summary">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Kind</TableHead>
                  <TableHead scope="col">What happens</TableHead>
                  <TableHead scope="col" className="text-right">
                    Records
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={`${r.data_category}-${r.action_taken}-${r.exemption_reason ?? ''}`} data-testid="summary-row">
                    <TableCell>{CATEGORY[r.data_category] ?? r.data_category}</TableCell>
                    <TableCell>
                      {actionLabel(r.action_taken)}
                      {r.exemption_reason ? `: ${reasonLabel(r.exemption_reason)}` : ''}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.items.toLocaleString('en-PK')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Students on this list</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {(students ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No student records are on this list.</p>
          ) : (
            <Table data-testid="run-students">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Student</TableHead>
                  <TableHead scope="col">GR number</TableHead>
                  <TableHead scope="col">Identifiers</TableHead>
                  <TableHead scope="col">Name and GR number</TableHead>
                  <TableHead scope="col">Fee history</TableHead>
                  <TableHead scope="col">Kept because</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(students ?? []).map((s) => (
                  <TableRow key={s.student_id} data-testid="student-row">
                    <TableCell className="font-medium">{s.name_en}</TableCell>
                    <TableCell>{s.gr_number}</TableCell>
                    <TableCell>{actionLabel(s.identifiers) || '—'}</TableCell>
                    <TableCell>{actionLabel(s.name_and_gr) || '—'}</TableCell>
                    <TableCell>{s.fee_entries > 0 ? `${s.fee_entries} entries, ${actionLabel(s.fee_state)}` : '—'}</TableCell>
                    <TableCell>{reasonLabel(s.kept_because) || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {(students ?? []).length >= SHOWN && <p className="text-xs text-muted-foreground">The first {SHOWN} students are shown. The table above counts everything.</p>}
          <p className="text-xs text-muted-foreground">Fee entries already deleted are no longer counted against a student here; the table above keeps the totals.</p>
        </CardContent>
      </Card>

      {canManage && (awaiting || approved) && (
        <div className="flex flex-wrap items-start gap-3" data-testid="run-decisions">
          {awaiting && !lapsed && toRemove > 0 && <ApproveListButton runId={run.id} toRemove={toRemove} />}
          <CancelListForm runId={run.id} approved={approved} />
        </div>
      )}
    </div>
  );
}
