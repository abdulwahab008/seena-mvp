import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Foldaway } from '@/components/ui/foldaway';
import { supabaseServer } from '@/lib/supabase/server';
import { isHrWriter, one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { IssueCertificateForm, TemplateForm } from './certificate-forms';
import { formatDatePk } from '@/lib/dates';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Certificates' };

export const dynamic = 'force-dynamic';

export default async function StaffCertificatesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const canIssue = isHrWriter(actor?.role);

  const [{ rows: certs, window }, { data: staff }, { data: templates }, { data: marks }] = await Promise.all([
    readPage(
      (from, to) =>
        supabase
          .from('staff_certificate')
          .select('id, certificate_no, cert_type, issued_at, override_id, staff:staff_id(full_name, employee_code)', { count: 'exact' })
          .order('issued_at', { ascending: false })
          .order('id')
          .range(from, to),
      sp.page,
    ),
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
        <Foldaway title="Issue a certificate" startOpen={certs.length === 0} data-testid="certificate-add">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-muted/40 px-3 py-2 text-sm" data-testid="certificate-marks">
              <span>Principal&apos;s signature: {hasMark('signature') ? <span className="text-success">uploaded</span> : <span className="text-muted-foreground">not uploaded</span>}</span>
              <span>School stamp: {hasMark('stamp') ? <span className="text-success">uploaded</span> : <span className="text-muted-foreground">not uploaded</span>}</span>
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
          </div>
        </Foldaway>
      )}

      <section className="rounded-lg border bg-card">
        <h2 className="border-b px-5 py-3 font-semibold">{seesAll ? 'Issued certificates' : 'My certificates'}</h2>
        {certs.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-muted-foreground" data-testid="certificate-list">
            No certificates have been issued.
          </p>
        ) : (
          <Table data-testid="certificate-list">
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Staff</TableHead>
                <TableHead>Certificate</TableHead>
                <TableHead>Issued</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {certs.map((c) => (
                <TableRow key={c.id} data-testid="certificate-row">
                  <TableCell className="font-medium tabular-nums">{c.certificate_no}</TableCell>
                  <TableCell>{one(c.staff)?.full_name}</TableCell>
                  <TableCell>{TYPE_LABEL[c.cert_type] ?? c.cert_type}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatDatePk(c.issued_at)}
                    {c.override_id ? ' · released by Owner override' : ''}
                  </TableCell>
                  <TableCell className="text-end">
                    <Button asChild size="sm" variant="outline">
                      <a href={`/api/staff-certificates/${c.id}/pdf`} target="_blank" rel="noreferrer" data-testid="print-certificate">
                        Print
                      </a>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
      <Pager window={window} what="certificates" hrefFor={(p) => listHref('/staff/certificates', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
