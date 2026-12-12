import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { isHrWriter, todayKarachi } from '@/lib/hr/current-role';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { formatDatePk } from '@/lib/dates';
import { AddDocumentForm, RenewForm, RunCheckButton } from './compliance-forms';
import { ActionForm } from '@/components/action-form';
import { saveDocumentPolicy } from './actions';
import { frameActor } from '@/lib/frame';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Compliance' };

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = { compliant: 'Compliant', non_compliant: 'Non-compliant', incomplete: 'Incomplete' };
const STATUS_VARIANT: Record<string, 'success' | 'destructive' | 'warning'> = { compliant: 'success', non_compliant: 'destructive', incomplete: 'warning' };

function daysUntil(iso: string, today: string): number {
  return Math.round((new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
}

export default async function StaffCompliancePage() {
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const today = todayKarachi();
  const canWrite = isHrWriter(actor?.role);

  const in60Days = new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10);
  const [{ data: compliance }, { data: documents }, { data: policies }, { data: staff }] = await Promise.all([
    supabase.from('v_staff_compliance').select('staff_id, employee_code, full_name, compliance_status, expired_types, missing_types').order('full_name'),
    // Papers expired or expiring within 60 days, in full.
    allRows((from, to) => supabase.from('staff_document').select('id, staff_record_id, label, document_type, expires_on').lte('expires_on', in60Days).order('expires_on').order('id').range(from, to)),
    supabase.from('document_type_policy').select('document_type, label, is_mandatory, applies_to_contract_types').order('label'),
    supabase.from('staff').select('id, full_name, employee_code').neq('employment_status', 'exited').order('full_name'),
  ]);
  // The last reminder sent for each of those papers, however long ago.
  const { data: reminders } = await allRowsFor(
    documents.map((d) => d.id),
    (ids, from, to) => supabase.from('staff_document_reminder').select('document_id, threshold_days, generated_at').in('document_id', ids).order('generated_at', { ascending: false }).order('id').range(from, to),
  );

  const rows = compliance ?? [];
  const nonCompliant = rows.filter((r) => r.compliance_status === 'non_compliant');
  const incomplete = rows.filter((r) => r.compliance_status === 'incomplete');
  const nameById = new Map((staff ?? []).map((s) => [s.id, s.full_name]));
  const lastReminder = new Map<string, number>();
  for (const r of reminders) if (!lastReminder.has(r.document_id)) lastReminder.set(r.document_id, r.threshold_days);
  const expiring = documents.filter((d) => d.expires_on && daysUntil(d.expires_on, today) <= 60);
  const typeLabel = new Map((policies ?? []).map((p) => [p.document_type, p.label]));
  const papers = (types: string[] | null) => (types ?? []).map((t) => typeLabel.get(t) ?? t.replace(/_/g, ' ')).join(', ');

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Compliance"
        description="Papers each staff member must keep valid, such as police verification and a medical certificate. Staff are reminded by SMS 60, 30, 14 and 7 days before a paper expires."
        actions={canWrite ? <RunCheckButton /> : null}
      />

      <p className="text-sm" data-testid="compliance-tiles">
        <span className="font-medium text-destructive" data-testid="tile-non-compliant">{nonCompliant.length}</span> with an expired paper ·{' '}
        <span className="font-medium" data-testid="tile-incomplete">{incomplete.length}</span> with a paper missing ·{' '}
        <span className="font-medium">{expiring.filter((d) => daysUntil(d.expires_on!, today) >= 0).length}</span> expiring in the next 60 days
      </p>

      {canWrite && (
        <section className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="font-semibold">Record a paper</h2>
          {(staff ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No staff yet. Register staff first.</p>
          ) : (
            <AddDocumentForm
              staff={(staff ?? []).map((s) => ({ id: s.id, name: `${s.full_name} (${s.employee_code})` }))}
              types={(policies ?? []).map((p) => ({ code: p.document_type, label: p.label }))}
            />
          )}
        </section>
      )}

      <section className="rounded-lg border bg-card">
        <h2 className="border-b px-5 py-3 font-semibold">Expiring or expired</h2>
        <div className="divide-y text-sm" data-testid="expiring-list">
          {expiring.length === 0 && <p className="px-5 py-6 text-center text-muted-foreground">Nothing expires in the next 60 days.</p>}
          {expiring.map((d) => {
            const left = daysUntil(d.expires_on!, today);
            return (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3" data-testid="expiring-row">
                <div>
                  <p className="font-medium">
                    {(d.staff_record_id && nameById.get(d.staff_record_id)) || 'Staff member'} · {d.label}
                  </p>
                  <p className={`text-xs ${left < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                    {left < 0 ? `Expired ${-left} day(s) ago` : left === 0 ? 'Expires today' : `Expires in ${left} day(s)`} ({formatDatePk(d.expires_on!)})
                    {lastReminder.has(d.id) ? ` · ${lastReminder.get(d.id)}-day reminder sent` : ''}
                  </p>
                </div>
                {canWrite && <RenewForm documentId={d.id} />}
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg border bg-card">
        <h2 className="border-b px-5 py-3 font-semibold">Each staff member</h2>
        {rows.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted-foreground">No staff records yet.</p>
        ) : (
          <Table data-testid="compliance-list">
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.staff_id} data-testid="compliance-row">
                  <TableCell>
                    {r.full_name} <span className="text-xs text-muted-foreground">({r.employee_code})</span>
                  </TableCell>
                  <TableCell className="text-xs">
                    {(r.expired_types ?? []).length > 0 && <span className="text-destructive">Expired: {papers(r.expired_types)}. </span>}
                    {(r.missing_types ?? []).length > 0 && <span className="text-muted-foreground">Missing: {papers(r.missing_types)}</span>}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge variant={STATUS_VARIANT[r.compliance_status ?? 'incomplete'] ?? 'outline'}>{STATUS_LABEL[r.compliance_status ?? ''] ?? r.compliance_status}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <details className="rounded-lg border bg-card p-5">
        <summary className="cursor-pointer select-none font-semibold">Which papers are required</summary>
        <div className="grid gap-6 pt-4 text-sm md:grid-cols-2">
          <ul className="space-y-1" data-testid="document-policies">
            {(policies ?? []).map((p) => (
              <li key={p.document_type} className="flex justify-between gap-2">
                <span>{p.label}</span>
                <span className={p.is_mandatory ? 'font-medium' : 'text-muted-foreground'}>
                  {p.is_mandatory ? 'Required' : 'Optional'}
                  {p.is_mandatory && p.applies_to_contract_types.length > 0 ? ` (${p.applies_to_contract_types.join(', ').replaceAll('_', ' ')} only)` : ''}
                </span>
              </li>
            ))}
          </ul>
          {canWrite && (
            <ActionForm
              testId="document-policy-form"
              submitLabel="Save rule"
              action={saveDocumentPolicy}
              fields={[
                {
                  name: 'documentType',
                  label: 'Paper',
                  type: 'select',
                  required: true,
                  options: [...(policies ?? []).map((p) => ({ value: p.document_type, label: p.label })), { value: 'new', label: 'A new kind of paper' }],
                },
                { name: 'label', label: 'Name shown to HR', required: true },
                {
                  name: 'mandatory',
                  label: 'Required',
                  type: 'select',
                  required: true,
                  options: [
                    { value: 'yes', label: 'Yes, flag staff without it' },
                    { value: 'no', label: 'No, optional' },
                  ],
                },
              ]}
            />
          )}
        </div>
      </details>
    </div>
  );
}
