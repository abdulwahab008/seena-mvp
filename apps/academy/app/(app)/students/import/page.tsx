import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { activeCampusFirst, withCampusLabel } from '@/lib/campus-context';
import { supabaseServer } from '@/lib/supabase/server';
import type { Json } from '@/lib/database.types';
import { CommitImportButton, UndoImportButton } from './commit-actions';
import { ImportForm } from './import-form';
import { GuardianImportForm } from './guardian-import-form';
import { formatDateTimePk } from '@/lib/dates';
import { allRows } from '@/lib/supabase/all-rows';
import { LatestOnly } from '@/components/ui/list-controls';
import { frameCampuses, frameRole } from '@/lib/frame';

export const metadata = { title: 'Bulk student import' };

// Same roles create_import_batch() itself admits, and the same set
// import_batch_campus_scope reads back.
const IMPORT_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer'];

// undo_import_batch()'s own, narrower list: the person who can silently
// erase a day of a clerk's work is deliberately not everyone who can
// create it (the same asymmetry FR-A15 drew around restore_record).
const UNDO_ROLES = ['super_admin', 'owner', 'principal'];

// A 5,000-row file can legitimately produce thousands of issues; the page
// shows the first slice and says how many more there are rather than
// rendering a report nobody scrolls through. The downloadable failure
// report is the complete version.
const REPORT_LIMIT = 200;

type ReportIssue = { rowNo: number; column: string; message: string; severity: string };

function toIssues(rows: Array<{ row_no: number; errors: Json }>): ReportIssue[] {
  return rows.flatMap((row) =>
    (Array.isArray(row.errors) ? row.errors : []).map((entry) => {
      const issue = entry as { column?: string; message?: string; severity?: string };
      return {
        rowNo: row.row_no,
        column: issue.column ?? '',
        message: issue.message ?? '',
        severity: issue.severity ?? 'error',
      };
    }),
  );
}

export default async function StudentImportPage({ searchParams }: { searchParams: Promise<{ batch?: string }> }) {
  const { batch: batchId } = await searchParams;
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();

  const heading = (
    <div>
      <h1 className="text-2xl font-semibold">Bulk student import</h1>
      <p className="text-sm text-muted-foreground">
        Upload your existing student register, see exactly what is wrong with it, then import the rows that are ready — all of
        them or none of them. A validation run on its own creates nothing.
      </p>
    </div>
  );

  if (!appUser || !IMPORT_ROLES.includes(appUser.app_role)) {
    return (
      <div className="space-y-6">
        {heading}
        <p className="text-sm text-muted-foreground" data-testid="import-forbidden">
          Only an Owner, Principal or Admissions Officer can import students.
        </p>
      </div>
    );
  }

  const batchColumns =
    'id, original_filename, commit_state, can_undo, total_rows, ok_rows, warning_rows, error_rows, committed_rows, committed_at, undo_deadline, undone_at, failed_row_no, failed_message, error_report_path, created_at';
  const [{ data: campuses }, { data: sessions }, { data: batches }, { data: linked }] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, name, campus:campus_id(name)').order('starts_on', { ascending: false }),
    supabase.from('v_import_batch').select(batchColumns).order('created_at', { ascending: false }).order('id').limit(10),
    // The run a link names, read on its own: it was looked for among the latest 10 only, so the
    // link to an older run opened an empty page.
    batchId ? supabase.from('v_import_batch').select(batchColumns).eq('id', batchId).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const batch = linked ?? null;
  let issues: ReportIssue[] = [];
  let shownRows = 0;
  let reportUrl: string | null = null;
  let newSections: { label: string; students: number }[] = [];

  if (batch) {
    const { data: rows } = await supabase
      .from('import_row')
      .select('row_no, errors')
      .eq('batch_id', batch.id!)
      .neq('severity', 'ok')
      .order('row_no')
      .limit(REPORT_LIMIT);
    issues = toIssues(rows ?? []);
    shownRows = (rows ?? []).length;

    if (batch.commit_state === 'validated') {
      const [{ data: planned }, { data: levels }] = await Promise.all([
        // Every row of the file that opens a new section, a page at a time: the "new sections" summary
        // counts students from these rows, and a file is often longer than 1,000 rows.
        allRows((from, to) =>
          supabase.from('import_row').select('normalised').eq('batch_id', batch.id!).neq('severity', 'error').not('normalised->>new_section', 'is', null).order('row_no').order('id').range(from, to),
        ),
        supabase.from('class_level').select('id, name_en, ordinal'),
      ]);
      const level = new Map((levels ?? []).map((l) => [l.id, l]));
      const count = new Map<string, { label: string; students: number; ordinal: number }>();
      for (const { normalised } of planned ?? []) {
        const n = normalised as { class_level_id?: string | null; new_class?: string | null; new_section?: string };
        const cl = level.get(n.class_level_id ?? '');
        const k = `${n.class_level_id ?? n.new_class?.toLowerCase()}|${n.new_section}`;
        const entry = count.get(k) ?? {
          label: cl ? `${cl.name_en} ${n.new_section}` : `${n.new_class} ${n.new_section} (new class)`,
          students: 0,
          ordinal: cl?.ordinal ?? Number.MAX_SAFE_INTEGER,
        };
        entry.students += 1;
        count.set(k, entry);
      }
      newSections = [...count.values()].sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
    }

    if (batch.error_report_path) {
      const { data: signed } = await supabase.storage
        .from('import-errors')
        .createSignedUrl(batch.error_report_path, 60 * 60);
      reportUrl = signed?.signedUrl ?? null;
    }
  }

  return (
    <div className="space-y-6">
      {heading}

      <ImportForm campuses={await activeCampusFirst(campuses)} sessions={(sessions ?? []).map(withCampusLabel)} />

      <GuardianImportForm />

      {batchId && !batch && (
        <p className="text-sm text-muted-foreground" data-testid="import-batch-missing">
          That validation run is not available.
        </p>
      )}

      {batch && (
        <div className="space-y-3" data-testid="import-report">
          <h2 className="text-lg font-medium">{batch.original_filename}</h2>
          <p className="text-sm" data-testid="import-report-summary">
            <span data-testid="import-report-ready">{batch.ok_rows}</span> ready ·{' '}
            <span data-testid="import-report-blocked">{batch.error_rows}</span> blocked ·{' '}
            <span data-testid="import-report-warnings">{batch.warning_rows}</span> with warnings, out of{' '}
            {batch.total_rows} row{batch.total_rows === 1 ? '' : 's'}.
          </p>

          {newSections.length > 0 && (
            <div className="rounded-lg border border-warning/30 bg-warning-muted p-4 text-sm text-foreground" data-testid="import-new-sections">
              <p className="font-medium">These classes and sections do not exist yet and are made when you import:</p>
              <p className="mt-1">{newSections.map((n) => `${n.label} (${n.students} student${n.students === 1 ? '' : 's'})`).join(', ')}</p>
              <p className="mt-1 text-xs">Each starts with 40 seats, or more if more students go into it. A new class goes at the end of the class list. Change seats and order later under Classes &amp; Sections.</p>
            </div>
          )}

          <div className="space-y-3 rounded-lg border p-4" data-testid="import-commit-panel">
            <p className="text-sm" data-testid="import-commit-state">
              {batch.commit_state}
            </p>

            {batch.commit_state === 'validated' && <CommitImportButton batchId={batch.id!} okRows={batch.ok_rows!} />}

            {batch.commit_state === 'failed' && (
              <>
                <p className="text-sm text-destructive" data-testid="import-commit-failed">
                  The import stopped at row {batch.failed_row_no} and was rolled back in full — no student, no GR number and
                  no enrolment was created. {batch.failed_message}
                </p>
                <CommitImportButton batchId={batch.id!} okRows={batch.ok_rows!} />
              </>
            )}

            {batch.commit_state === 'committed' && (
              <>
                <p className="text-sm" data-testid="import-committed-summary">
                  Imported <span data-testid="import-committed-rows">{batch.committed_rows}</span> student
                  {batch.committed_rows === 1 ? '' : 's'} on {formatDateTimePk(batch.committed_at!)}.
                </p>
                {batch.can_undo ? (
                  <>
                    <p className="text-xs text-muted-foreground" data-testid="import-undo-deadline">
                      This import can be undone until {formatDateTimePk(batch.undo_deadline!)}, as long as no fee or
                      attendance record references an imported student.
                    </p>
                    {UNDO_ROLES.includes(appUser.app_role) && <UndoImportButton batchId={batch.id!} />}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground" data-testid="import-undo-closed">
                    The 24-hour window for undoing this import has closed.
                  </p>
                )}
              </>
            )}

            {batch.commit_state === 'undone' && (
              <p className="text-sm text-muted-foreground" data-testid="import-undone">
                This import was undone on {formatDateTimePk(batch.undone_at!)}. Upload the file again to retry.
              </p>
            )}

            {reportUrl && (
              <a href={reportUrl} className="block text-sm underline" download data-testid="import-failure-report-link">
                Download the failure report ({batch.error_rows} blocked row{batch.error_rows === 1 ? '' : 's'})
              </a>
            )}
          </div>

          {issues.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="import-report-clean">
              Every row is ready to import.
            </p>
          ) : (
            <Table data-testid="import-report-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Row</TableHead>
                  <TableHead>Column</TableHead>
                  <TableHead>Problem</TableHead>
                  <TableHead>Severity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {issues.map((issue, i) => (
                  <TableRow key={`${issue.rowNo}-${issue.column}-${i}`} className="[&>td]:align-top" data-testid={`import-issue-${issue.rowNo}-${issue.column}`}>
                    <TableCell className="tabular-nums">{issue.rowNo}</TableCell>
                    <TableCell className="font-mono text-xs">{issue.column}</TableCell>
                    <TableCell>{issue.message}</TableCell>
                    <TableCell className="text-xs uppercase">{issue.severity === 'warning' ? 'Warning' : 'Blocked'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {shownRows === REPORT_LIMIT && batch.error_rows! + batch.warning_rows! > REPORT_LIMIT && (
            <p className="text-xs text-muted-foreground" data-testid="import-report-truncated">
              Showing the first {REPORT_LIMIT} affected rows of {batch.error_rows! + batch.warning_rows!}.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <h2 className="text-lg font-medium">Recent import runs</h2>
        {(batches ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No file has been validated yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {(batches ?? []).map((b) => (
              <li key={b.id} data-testid={`import-batch-${b.id}`}>
                <Link href={`/students/import?batch=${b.id}`} className="underline">
                  {b.original_filename}
                </Link>{' '}
                <span className="text-muted-foreground">
                  — {b.ok_rows} ready, {b.error_rows} blocked, {b.commit_state} ({formatDateTimePk(b.created_at!)})
                </span>
              </li>
            ))}
          </ul>
        )}
        <LatestOnly shown={(batches ?? []).length} limit={10} what="runs" />
      </div>
    </div>
  );
}
