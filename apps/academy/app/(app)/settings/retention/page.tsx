import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DryRunButton, PolicyRow } from './policy-forms';
import { HoldForm, PrepareListButton, PurgeSwitch, ReleaseHoldButton } from './purge-controls';
import { RUN_STATE, fmtDate } from './run-labels';
import { frameRole } from '@/lib/frame';
import { Pager, LatestOnly } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Data retention' };

const LABEL: Record<string, { name: string; what: string }> = {
  student_identity: { name: 'Student identifiers', what: 'B-Form number and photo are removed after the student leaves.' },
  student_name_gr: { name: 'Student name and GR number', what: 'Replaced by a one-way pseudonym. Never for a student named on an issued certificate.' },
  guardian_contact: { name: 'Guardian contact details', what: 'CNIC, phones and email are removed once every linked child has left.' },
  fee_ledger: { name: 'Fee history', what: 'Deleted for a student who has left, in one piece, once its newest entry is older than the end of that year plus the period.' },
};
const ORDER = ['student_identity', 'student_name_gr', 'guardian_contact', 'fee_ledger'] as const;

export default async function RetentionPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const runColumns = 'id, as_of, dry_run, status, candidates_count, purged_count, exempted_count, skipped_count, started_at, expires_at, approved_at, cancel_reason, last_error';
  const [{ data: policies }, { data: runs }, { data: openRuns }, { data: setting }, { rows: holds, window }] = await Promise.all([
    supabase.from('retention_policy').select('tenant_id, data_category, retention_years'),
    supabase.from('retention_purge_run').select(runColumns).order('started_at', { ascending: false }).order('id').limit(15),
    // The list waiting for approval or for the nightly job, asked for on its own: it used to be
    // looked for among the latest 15 runs only, and fifteen dry runs after it hid it.
    supabase.from('retention_purge_run').select(runColumns).eq('dry_run', false).in('status', ['awaiting_approval', 'running']).order('started_at', { ascending: false }).limit(1),
    supabase.from('retention_setting').select('purge_enabled, changed_at').maybeSingle(),
    readPage((from, to) => supabase.from('retention_hold').select('id, reason, placed_at, student:student_id(name_en, gr_number)', { count: 'exact' }).is('released_at', null).order('placed_at', { ascending: false }).order('id').range(from, to), sp.page),
  ]);
  const { data: profile } = await frameRole();
  const canEdit = profile?.app_role === 'super_admin';
  const canManage = profile?.app_role === 'super_admin' || profile?.app_role === 'owner';
  const years = (cat: string) => (policies ?? []).find((p) => p.data_category === cat && p.tenant_id !== null)?.retention_years ?? (policies ?? []).find((p) => p.data_category === cat)?.retention_years ?? 0;

  const purgeOn = setting?.purge_enabled === true;
  const open = (openRuns ?? [])[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Data retention</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Personal data of students who left long ago can be removed after the periods below; statutory records stay. Nothing is removed unless the school turns purging on, and then only after an
          Owner or Super Admin has read the list of what is due and approved it. Anyone named on an issued certificate keeps their name and GR number.
        </p>
      </div>

      {open && (
        <Alert variant={open.status === 'awaiting_approval' ? 'warning' : 'info'} title={open.status === 'awaiting_approval' ? 'A list is waiting for approval' : 'An approved list is waiting for the nightly job'} data-testid="open-list">
          <p>
            {open.status === 'awaiting_approval'
              ? `Prepared on ${fmtDate(open.started_at)}. Nothing on it is removed unless it is approved. It lapses on ${fmtDate(open.expires_at)}.`
              : `Approved on ${fmtDate(open.approved_at)}. The nightly job (03:30) carries it out; until then it can still be stopped.`}{' '}
            <Link href={`/settings/retention/${open.id}`} className="font-medium text-primary underline-offset-4 hover:underline" data-testid="open-list-link">
              {open.status === 'awaiting_approval' ? 'Read the list' : 'Open the list'}
            </Link>
          </p>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Purging</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-start justify-between gap-3 text-sm" data-testid="purge-state" data-enabled={purgeOn ? 'on' : 'off'}>
          <span className="max-w-2xl space-y-1">
            <span className="flex items-center gap-2">
              <Badge variant={purgeOn ? 'warning' : 'outline'}>{purgeOn ? 'On' : 'Off'}</Badge>
              <strong>{purgeOn ? 'A list is prepared on the 1st of each month.' : 'Nothing of this school is ever purged.'}</strong>
            </span>
            <span className="block text-xs text-muted-foreground">
              {purgeOn
                ? 'A prepared list waits 21 days for approval and then lapses. Approved lists are carried out by the nightly job at 03:30. Turning purging off cancels any open list.'
                : 'Turn it on when the school has decided to remove old personal data. You will still approve every list before anything is removed.'}
            </span>
          </span>
          {canManage && <PurgeSwitch enabled={purgeOn} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Retention periods</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm" data-testid="retention-policies">
          {ORDER.map((c) => (
            <div key={c} className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" data-testid="policy-row">
              <span>
                <strong>{LABEL[c]!.name}</strong>
                <span className="block text-xs text-muted-foreground">{LABEL[c]!.what}</span>
              </span>
              <PolicyRow category={c} years={years(c)} canEdit={canEdit} />
            </div>
          ))}
          {!canEdit && <p className="text-xs text-muted-foreground">Only a Super Admin can change these.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Legal holds</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm" data-testid="retention-holds">
          <p className="max-w-3xl text-xs text-muted-foreground">
            A hold keeps one student&apos;s identifiers, name, fee history and their guardians&apos; contact details out of every purge, whatever the periods say, until it is released. Use it for a
            dispute, a court order or an inspection.
          </p>
          {holds.length === 0 && <p className="text-muted-foreground">No student is on hold.</p>}
          {holds.map((h) => {
            const s = Array.isArray(h.student) ? h.student[0] : h.student;
            const name = s?.name_en ?? 'Student';
            return (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" data-testid="hold-row">
                <span>
                  <strong>{name}</strong> <span className="text-muted-foreground">· GR {s?.gr_number ?? '?'}</span>
                  <span className="block text-xs text-muted-foreground">
                    {h.reason} · since {fmtDate(h.placed_at)}
                  </span>
                </span>
                {canManage && <ReleaseHoldButton holdId={h.id} studentName={name} />}
              </div>
            );
          })}
          {canManage && <HoldForm />}
        </CardContent>
      </Card>

      {canManage && (
        <div className="flex flex-wrap items-start gap-3">
          <DryRunButton />
          {purgeOn && !open && <PrepareListButton />}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Lists and dry runs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm" data-testid="retention-runs">
          {(runs ?? []).length === 0 && <p className="text-muted-foreground">None yet.</p>}
          {(runs ?? []).map((r) => {
            const state = RUN_STATE[r.status] ?? { label: r.status, variant: 'outline' as const };
            return (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" data-testid="retention-run" data-status={r.status}>
                <span>
                  <Link href={`/settings/retention/${r.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                    {r.as_of}
                  </Link>{' '}
                  · {r.candidates_count} listed · {r.purged_count} removed · {r.exempted_count} kept
                  {r.skipped_count > 0 ? ` · ${r.skipped_count} skipped` : ''}
                  {r.cancel_reason && <span className="block text-xs text-muted-foreground">{r.cancel_reason}</span>}
                  {r.last_error && <span className="block text-xs text-destructive">The last attempt failed and will be tried again tonight.</span>}
                </span>
                <span className="flex gap-2">
                  {r.dry_run && <Badge variant="outline">dry run</Badge>}
                  <Badge variant={state.variant}>{r.dry_run && r.status === 'done' ? 'listed' : state.label}</Badge>
                </span>
              </div>
            );
          })}
          <LatestOnly shown={(runs ?? []).length} limit={15} what="lists and dry runs" />
        </CardContent>
      </Card>
      <Pager window={window} what="students on hold" hrefFor={(p) => listHref('/settings/retention', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
