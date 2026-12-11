import { supabaseServer } from '@/lib/supabase/server';
import { isHrWriter, one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { IssueCertificateForm, TemplateForm } from './certificate-forms';
import { formatDatePk } from '@/lib/dates';
import { frameActor } from '@/lib/frame';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';

export const metadata = { title: 'Certificates' };

export const dynamic = 'force-dynamic';

export default async function StaffCertificatesPage() {
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const canIssue = isHrWriter(actor?.role);

  const [{ data: certs }, { data: staff }, { data: templates }, { data: marks }] = await Promise.all([
    supabase
      .from('staff_certificate')
      .select('id, certificate_no, cert_type, issued_at, override_id, staff:staff_id(full_name, employee_code)')
      .order('issued_at', { ascending: false })
      .limit(200),
    canIssue ? supabase.from('staff').select('id, full_name, employee_code').order('full_name') : Promise.resolve({ data: [] as { id: string; full_name: string; employee_code: string }[] }),
    canIssue ? supabase.from('staff_certificate_template').select('cert_type, title, body_html, number_format').order('cert_type') : Promise.resolve({ data: [] as { cert_type: string; title: string; body_html: string; number_format: string }[] }),
    supabase.from('branding_asset').select('asset_type').is('campus_id', null).eq('is_current', true).in('asset_type', ['signature', 'stamp']),
  ]);
  const hasMark = (t: string) => (marks ?? []).some((m) => m.asset_type === t);
  const canUploadMarks = ['super_admin', 'owner', 'principal'].includes(actor?.role ?? '');

  const TYPE_LABEL: Record<string, string> = { experience: 'Experience', service: 'Service', noc: 'No objection' };
  const seesAll = canIssue || actor?.role === 'principal';

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Certificates"
        description="Experience, service and no-objection certificates on your school's letterhead. Each gets the next number, and a reprint is always identical."
      />

      {canIssue && (
        <section className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="font-semibold">Issue a certificate</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-muted/40 px-3 py-2 text-sm" data-testid="certificate-marks">
            <span>Principal&apos;s signature: {hasMark('signature') ? <span className="text-emerald-700">uploaded</span> : <span className="text-muted-foreground">not uploaded</span>}</span>
            <span>School stamp: {hasMark('stamp') ? <span className="text-emerald-700">uploaded</span> : <span className="text-muted-foreground">not uploaded</span>}</span>
            {canUploadMarks ? (
              <Button asChild size="sm" variant="outline">
                <a href="/branding">{hasMark('signature') && hasMark('stamp') ? 'Change signature or stamp' : 'Upload signature and stamp'}</a>
              </Button>
            ) : (
              !(hasMark('signature') && hasMark('stamp')) && <span className="text-muted-foreground">Ask the principal to upload them under School branding.</span>
            )}
            <span className="w-full text-xs text-muted-foreground">They are printed on each certificate the first time it is printed. A certificate already printed keeps what it had.</span>
          </div>
          <IssueCertificateForm staff={(staff ?? []).map((s) => ({ id: s.id, name: `${s.full_name} (${s.employee_code})` }))} isOwner={actor?.role === 'owner' || actor?.role === 'super_admin'} />
        </section>
      )}

      <section className="rounded-lg border bg-card">
        <h2 className="border-b px-5 py-3 font-semibold">{seesAll ? 'Issued certificates' : 'My certificates'}</h2>
        {(certs ?? []).length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted-foreground" data-testid="certificate-list">
            No certificates have been issued.
          </p>
        ) : (
          <table className="w-full text-sm" data-testid="certificate-list">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-5 py-2 font-medium">Number</th>
                <th scope="col" className="px-3 py-2 font-medium">Staff</th>
                <th scope="col" className="px-3 py-2 font-medium">Certificate</th>
                <th scope="col" className="px-3 py-2 font-medium">Issued</th>
                <th scope="col" className="px-5 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {(certs ?? []).map((c) => (
                <tr key={c.id} data-testid="certificate-row">
                  <td className="px-5 py-3 font-medium tabular-nums">{c.certificate_no}</td>
                  <td className="px-3 py-3">{one(c.staff)?.full_name}</td>
                  <td className="px-3 py-3">{TYPE_LABEL[c.cert_type] ?? c.cert_type}</td>
                  <td className="px-3 py-3 text-muted-foreground">
                    {formatDatePk(c.issued_at)}
                    {c.override_id ? ' · released by Owner override' : ''}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <Button asChild size="sm" variant="outline">
                      <a href={`/api/staff-certificates/${c.id}/pdf`} target="_blank" rel="noreferrer" data-testid="print-certificate">
                        Print
                      </a>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {canIssue && (templates ?? []).length > 0 && (
        <details className="rounded-lg border bg-card p-5">
          <summary className="cursor-pointer select-none font-semibold">Change the wording of a certificate</summary>
          <div className="pt-4">
            <TemplateForm templates={(templates ?? []).map((t) => ({ certType: t.cert_type, title: t.title, bodyHtml: t.body_html, numberFormat: t.number_format }))} />
          </div>
        </details>
      )}
      <LatestOnlyNote shown={(certs ?? []).length} limit={200} what="certificates" />
    </div>
  );
}
