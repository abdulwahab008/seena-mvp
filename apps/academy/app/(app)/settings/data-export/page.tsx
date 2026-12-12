import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RequestExportButton } from './request-button';
import { formatDateTimePk } from '@/lib/dates';
import { LatestOnly } from '@/components/ui/list-controls';
import { readableBytes } from '@/lib/tenant-export/archive';

export const metadata = { title: 'Export school data' };

// FR-A19: a copy of the school's records in open formats (UTF-8 CSV with a byte-order mark so
// Excel shows Urdu correctly, a README and a manifest of row counts). Owner only.
// Audit HR-16: the archive has every table of records (data/) and files with names in place of
// ids (readable/). The screen says what is in it and what is not.
export default async function DataExportPage() {
  const supabase = await supabaseServer();
  const { data: permissions } = await supabase.rpc('my_effective_permissions');
  const allowed = (permissions ?? []).includes('tenant.export');

  const { data: requests } = allowed
    ? await supabase.from('data_export_request').select('id, status, bytes, checksum_sha256, row_counts, expires_at, created_at, completed_at, error').order('created_at', { ascending: false }).limit(20)
    : { data: [] };
  const busy = (requests ?? []).some((r) => r.status === 'queued' || r.status === 'running');
  // Audit HR-16: the uploaded files come in parts beside the records archive, each its own download.
  const { data: partRows } = (requests ?? []).length
    ? await supabase
        .from('data_export_file_part')
        .select('request_id, part, file_count, bytes')
        .in('request_id', (requests ?? []).map((r) => r.id))
        .not('storage_path', 'is', null)
        .order('part')
    : { data: [] };
  const partsByRequest = new Map<string, { part: number; file_count: number; bytes: number }[]>();
  for (const p of partRows ?? []) partsByRequest.set(p.request_id, [...(partsByRequest.get(p.request_id) ?? []), p]);
  const now = Date.now();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Export school data</h1>
        <p className="text-sm text-muted-foreground">
          A ZIP file with all of the school&apos;s records, and its uploaded files beside it. Your records are yours: no lock-in.
        </p>
      </div>

      {!allowed ? (
        <div role="alert" className="rounded-md border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="export-not-permitted">
          Only the school owner can export all school data.
        </div>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-3 pt-6 text-sm">
              <RequestExportButton busy={busy} />
              <p className="text-muted-foreground">The archive is private and its download link works for 72 hours; after that you can simply request a new one.</p>
              <div className="space-y-1 text-muted-foreground" data-testid="export-contents">
                <p className="font-medium text-foreground">What is in the file</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <span className="text-foreground">readable</span>: files to open in Excel, with names in place of codes. Students with class, section and guardian; daily attendance; challans, payments and the
                    fee ledger; marks and results; staff, staff attendance, payroll and leave.
                  </li>
                  <li>
                    <span className="text-foreground">data</span>: every record the school has entered, one file per table, exactly as stored. Admissions, timetable, exams, fees, accounts, HR, library, transport,
                    hostel, stock and messages are all here.
                  </li>
                  <li>
                    <span className="text-foreground">README.txt</span>: how the files fit together, and the list of what is left out and why.
                  </li>
                  <li>
                    <span className="text-foreground">Uploaded files</span>: photographs, scanned documents and the PDFs the system made (certificates, report cards, payslips), in separate ZIP files
                    of about 200 MB each, downloaded from here. The records say which file is whose.
                  </li>
                </ul>
                <p>
                  Not in the file: passwords and keys (the sign-in email or phone of each user is in, so their sign-ins can be made again); the audit trail, which has its own export; and files made by
                  exports and imports, which can be made again. Loading an archive back into a database is done by technical support with the restore script, not from this screen.
                </p>
                <p>It holds personal data, including medical notes, identity numbers, salaries and bank details. Keep it safe.</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Your exports</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm" data-testid="tenant-exports">
              {(requests ?? []).length === 0 && <p className="text-muted-foreground">No exports yet.</p>}
              {(requests ?? []).map((r) => {
                const live = r.status === 'done' && r.expires_at !== null && new Date(r.expires_at).getTime() > now;
                // Records are the rows in data/. The readable files repeat some of them, so they are not added in.
                // (An archive made before the two folders existed has neither prefix: all of it counts.)
                const counts = Object.entries((r.row_counts ?? {}) as Record<string, number>);
                const total = r.row_counts ? counts.filter(([file]) => !file.startsWith('readable/')).reduce((s, [, n]) => s + Number(n), 0) : null;
                return (
                  <div key={r.id} className="space-y-1 border-b pb-3" data-testid="tenant-export">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{formatDateTimePk(r.created_at)}</span>
                      <span className="flex items-center gap-3">
                        <Badge variant={r.status === 'done' && live ? 'success' : r.status === 'failed' ? 'destructive' : 'outline'}>{r.status === 'done' && !live ? 'expired' : r.status}</Badge>
                        {live && (
                          <a className="underline-offset-2 hover:underline" href={`/api/tenant-exports/${r.id}/download`} data-testid="tenant-export-download">
                            Download
                          </a>
                        )}
                      </span>
                    </div>
                    {live && (partsByRequest.get(r.id) ?? []).length > 0 && (
                      <p className="flex flex-wrap gap-x-3 text-xs" data-testid="tenant-export-parts">
                        <span className="text-muted-foreground">Uploaded files:</span>
                        {(partsByRequest.get(r.id) ?? []).map((p) => (
                          <a key={p.part} className="underline-offset-2 hover:underline" href={`/api/tenant-exports/${r.id}/download?part=${p.part}`} data-testid="tenant-export-part">
                            Part {p.part} ({p.file_count.toLocaleString('en-PK')} {p.file_count === 1 ? 'file' : 'files'}, {readableBytes(Number(p.bytes))})
                          </a>
                        ))}
                      </p>
                    )}
                    {r.status === 'done' && (
                      <p className="text-xs text-muted-foreground">
                        {total?.toLocaleString('en-PK')} records in {counts.length} files · {r.bytes ? `${(Number(r.bytes) / 1024).toFixed(0)} KB` : ''} · SHA-256 {r.checksum_sha256?.slice(0, 16)}…
                        {live ? ` · link valid until ${formatDateTimePk(r.expires_at!)}` : ' · the link has expired — request a new export'}
                      </p>
                    )}
                    {r.status === 'failed' && r.error && <p className="text-xs text-destructive">{r.error}</p>}
                  </div>
                );
              })}
              <LatestOnly shown={(requests ?? []).length} limit={20} what="exports" />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
