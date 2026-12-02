import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor, isHrWriter, one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { IssueCertificateForm, TemplateForm } from './certificate-forms';
import { formatDatePk } from '@/lib/dates';

export const dynamic = 'force-dynamic';

export default async function StaffCertificatesPage() {
  const actor = await getCurrentActor();
  const supabase = await supabaseServer();
  const canIssue = isHrWriter(actor?.role);

  const [{ data: certs }, { data: staff }, { data: templates }] = await Promise.all([
    supabase
      .from('staff_certificate')
      .select('id, certificate_no, cert_type, issued_at, override_id, staff:staff_id(full_name, employee_code)')
      .order('issued_at', { ascending: false })
      .limit(200),
    canIssue ? supabase.from('staff').select('id, full_name, employee_code').order('full_name') : Promise.resolve({ data: [] as { id: string; full_name: string; employee_code: string }[] }),
    canIssue ? supabase.from('staff_certificate_template').select('cert_type, title, body_html, number_format').order('cert_type') : Promise.resolve({ data: [] as { cert_type: string; title: string; body_html: string; number_format: string }[] }),
  ]);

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
                <th className="px-5 py-2 font-medium">Number</th>
                <th className="px-3 py-2 font-medium">Staff</th>
                <th className="px-3 py-2 font-medium">Certificate</th>
                <th className="px-3 py-2 font-medium">Issued</th>
                <th className="px-5 py-2" />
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
    </div>
  );
}
