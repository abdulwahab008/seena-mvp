'use client';

import { useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { checkStaffImport, importStaff, type ImportResult } from './actions';
import { LoginSlipCard, printSlips } from '../login-slip';
import { InviteLinkPanel } from '../invite-link-panel';
import type { StaffImportRow } from '@/lib/staff-import';
import { roleLabel } from '@/lib/staff-roles';
import { toCsv } from '@/lib/csv';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

const schema = z.object({ file: z.custom<FileList>((v) => v instanceof FileList && v.length === 1, 'Choose a CSV file.') });

type Result = Required<Pick<ImportResult, 'created' | 'failed' | 'slips' | 'invites' | 'notes'>>;

function downloadProblems(rows: { rowNo: number; name: string; problem: string }[]) {
  const csv = toCsv(['Row in your file', 'Name', 'What to fix'], rows.map((r) => [r.rowNo, r.name, r.problem]));
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'staff-rows-to-fix.csv' });
  a.click();
  URL.revokeObjectURL(url);
}

export function StaffImportForm({ campusId, campusName }: { campusId: string; campusName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rows, setRows] = useState<StaffImportRow[] | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [giveLogins, setGiveLogins] = useState(true);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onCheck = handleSubmit((v) =>
    startTransition(async () => {
      setResult(null);
      const fd = new FormData();
      fd.set('file', v.file[0]!);
      const r = await checkStaffImport(fd);
      if (r.error) {
        setRows(null);
        return void toast.error(r.error);
      }
      setRows(r.rows ?? []);
    }),
  );

  const ready = (rows ?? []).filter((r) => r.values);
  const problems = (rows ?? []).filter((r) => !r.values);
  const toCheck = ready.filter((r) => r.warnings.length > 0);

  const onImport = () =>
    startTransition(async () => {
      const r = await importStaff(campusId, ready, giveLogins);
      if (r.error) return void toast.error(r.error);
      setResult({ created: r.created ?? 0, failed: r.failed ?? [], slips: r.slips ?? [], invites: r.invites ?? [], notes: r.notes ?? [] });
      setRows(null);
      toast.success(`Added ${r.created} staff to ${campusName}.`);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <form onSubmit={onCheck} className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-5" noValidate>
        <div className="space-y-1">
          <Label htmlFor="staff-file">Your CSV file</Label>
          <input id="staff-file" type="file" accept=".csv,text/csv" className="block text-sm" {...register('file')} data-testid="staff-file" />
          {errors.file && <p className="text-xs text-destructive">{String(errors.file.message)}</p>}
        </div>
        <Button type="submit" disabled={pending} data-testid="check-staff-file">
          {pending && !rows ? 'Checking…' : 'Check file'}
        </Button>
      </form>

      {rows && (
        <div className="space-y-3 rounded-lg border bg-card p-5" data-testid="staff-preview">
          <p className="text-sm" data-testid="staff-preview-summary">
            <span className="font-medium">{ready.length}</span> ready to add
            {problems.length > 0 && (
              <>
                {' · '}
                <span className="font-medium text-destructive">{problems.length}</span> need fixing (they will be skipped)
              </>
            )}
            {toCheck.length > 0 && (
              <>
                {' · '}
                <span className="font-medium text-amber-700">{toCheck.length}</span> to look at
              </>
            )}
          </p>
          <div className="max-h-[28rem] overflow-y-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/60 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Row</th>
                  <th scope="col" className="px-3 py-2 font-medium">Name</th>
                  <th scope="col" className="px-3 py-2 font-medium">Role</th>
                  <th scope="col" className="px-3 py-2 font-medium">Login</th>
                  <th scope="col" className="px-3 py-2 font-medium">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.rowNo} data-testid={`staff-row-${r.rowNo}`}>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.rowNo}</td>
                    <td className="px-3 py-2">{r.name || '—'}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.values ? (r.values.role ? roleLabel(r.values.role) : 'Not set') : ''}</td>
                    <td className="px-3 py-2 text-muted-foreground">{r.values ? (!r.values.role ? 'After the role is set' : r.values.email ? 'Email invitation' : giveLogins ? 'Username' : 'None yet') : ''}</td>
                    <td className="px-3 py-2">
                      {r.values ? (
                        <>
                          <span className="text-emerald-700">Ready</span>
                          {r.warnings.length > 0 && (
                            <ul className="space-y-0.5 text-amber-700" data-testid="row-warnings">
                              {r.warnings.map((w) => (
                                <li key={w}>{w}</li>
                              ))}
                            </ul>
                          )}
                        </>
                      ) : (
                        <ul className="space-y-0.5 text-destructive">
                          {r.errors.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={giveLogins} onChange={(e) => setGiveLogins(e.target.checked)} data-testid="give-logins" />
            <span>Give everyone a login. Staff with an email get an invitation; the rest get a username and temporary password on a printable slip.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={onImport} disabled={pending || ready.length === 0} data-testid="import-staff">
              {pending ? 'Adding…' : `Add ${ready.length} staff`}
            </Button>
            {problems.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadProblems(problems.map((r) => ({ rowNo: r.rowNo, name: r.name, problem: r.errors.join(' ') })))}
              >
                Download rows to fix
              </Button>
            )}
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-2 rounded-lg border bg-card p-5" data-testid="staff-import-result">
          <p className="text-sm">
            Added <span className="font-medium">{result.created}</span> staff. They are on the{' '}
            <Link href="/staff" className="font-medium underline">
              staff list
            </Link>{' '}
            with their employee codes.
          </p>
          {result.notes.length > 0 && (
            <ul className="space-y-0.5 border-t pt-3 text-sm text-amber-700" data-testid="import-notes">
              {result.notes.map((n) => (
                <li key={`${n.rowNo}-${n.note}`}>
                  Row {n.rowNo} ({n.name}): {n.note}
                </li>
              ))}
            </ul>
          )}
          {result.slips.length > 0 && (
            <div className="space-y-2 border-t pt-3" data-testid="import-slips">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Login slips ({result.slips.length}). The passwords are shown only now, so print or share them before leaving.</p>
                <Button type="button" size="sm" onClick={() => printSlips(result.slips)}>
                  Print all slips
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {result.slips.map((s) => (
                  <LoginSlipCard key={s.username} slip={s} />
                ))}
              </div>
            </div>
          )}
          {result.invites.length > 0 && (
            <div className="space-y-2 border-t pt-3" data-testid="import-invites">
              <p className="text-sm font-medium">Email invitations ({result.invites.length})</p>
              {result.invites.map((i) => (
                <div key={i.email} className="space-y-1">
                  <p className="text-sm">{i.name}</p>
                  <InviteLinkPanel email={i.email} delivery={{ link: i.link, emailed: i.emailed, note: null }} />
                </div>
              ))}
            </div>
          )}
          {result.failed.length > 0 && (
            <>
              <ul className="text-sm text-destructive">
                {result.failed.map((f) => (
                  <li key={f.rowNo}>
                    Row {f.rowNo} ({f.name}): {f.error}
                  </li>
                ))}
              </ul>
              <Button type="button" variant="outline" size="sm" onClick={() => downloadProblems(result.failed.map((f) => ({ rowNo: f.rowNo, name: f.name, problem: f.error })))}>
                Download rows that were not added
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
