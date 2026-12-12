'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { useState, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { issueTransferCertificate, getClearanceSummary, type ClearanceItem } from './actions';
import type { CertificateLanguageCode } from '@/lib/validation/certificates';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { formatDatePk, todayPk } from '@/lib/dates';
import { formatPkr } from '@/lib/format-money';
import { PersonPicker } from '@/components/ui/person-picker';
import { Field, FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';

export type CandidateRow = {
  id: string;
  /** 'left' for a student who was withdrawn before asking for the certificate. */
  status: 'active' | 'left';
  /** The leaving date a withdrawal recorded; the certificate carries it. */
  left_on: string | null;
  student: { id: string; name_en: string; gr_number: string } | null;
  class_level: { name_en: string } | null;
  section: { name: string } | null;
};

export type IssuedRow = {
  id: string;
  serial_no: string;
  status: 'issued' | 'void' | 'cancelled';
  issued_at: string;
  pdf_path: string;
  revoke_reason: string | null;
  student: { name_en: string; gr_number: string } | null;
  downloadUrl: string | null;
};

export type TemplateOption = {
  id: string;
  board_code: string | null;
  language: CertificateLanguageCode;
  version: number;
  title: string;
};

const ANY_BOARD = '__any__';
const LANGUAGE_LABEL: Record<CertificateLanguageCode, string> = { en: 'English', ur: 'اردو (Urdu)' };

function templateValue(t: TemplateOption): string {
  return `${t.board_code ?? ANY_BOARD}|${t.language}`;
}

function templateLabel(t: TemplateOption): string {
  return `${t.board_code ?? 'Any board'} · ${LANGUAGE_LABEL[t.language]} · v${t.version} — ${t.title}`;
}

function candidateLabel(c: CandidateRow): string {
  const where = [c.class_level?.name_en, c.section?.name].filter(Boolean).join(' · ');
  const gone = c.status === 'left' && c.left_on ? ` — left ${formatDatePk(c.left_on)}` : '';
  return `${c.student?.name_en ?? 'Unknown'} (${c.student?.gr_number ?? '—'})${where ? ` — ${where}` : ''}${gone}`;
}

export function IssueTransferCertificate({
  candidates,
  issued,
  templates,
  initialEnrolmentId = '',
  pager,
}: {
  candidates: CandidateRow[];
  issued: IssuedRow[];
  templates: TemplateOption[];
  /** The register's pager, drawn on the server (its links are built there). */
  pager?: React.ReactNode;
  /** From a link on the student's page: the form opens on that student. */
  initialEnrolmentId?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [enrolmentId, setEnrolmentId] = useState<string>(candidates.some((c) => c.id === initialEnrolmentId) ? initialEnrolmentId : '');
  const [leavingDate, setLeavingDate] = useState<string>(todayPk());
  const [reason, setReason] = useState('');
  const [conduct, setConduct] = useState('Good');
  const [template, setTemplate] = useState<string>(templates[0] ? templateValue(templates[0]) : '');
  // AC2's rejection has to stay on screen with the serial in it, not
  // disappear with a toast — it is the number the officer has to go and
  // find the existing document by.
  const [issueError, setIssueError] = useState<string | null>(null);
  const [lastIssued, setLastIssued] = useState<{ serialNo: string; downloadUrl?: string } | null>(null);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay under the form.
  const fields = useFieldErrors();

  // FR-T04: Dues clearance gate
  const [clearanceItems, setClearanceItems] = useState<ClearanceItem[]>([]);
  const [loadingClearance, setLoadingClearance] = useState<boolean>(false);
  const [overrideReason, setOverrideReason] = useState<string>('');

  const selectedCandidate = candidates.find((c) => c.id === enrolmentId) ?? null;
  // Withdrawn first: the leaving date is the withdrawal's and is not asked for again.
  const withdrawnOn = selectedCandidate?.status === 'left' ? selectedCandidate.left_on : null;

  useEffect(() => {
    if (!selectedCandidate?.student?.id) {
      setClearanceItems([]);
      return;
    }
    let cancelled = false;
    setLoadingClearance(true);
    getClearanceSummary(selectedCandidate.student.id)
      .then((res) => {
        if (!cancelled) {
          setClearanceItems(res.items);
        }
      })
      .catch(() => {
        if (!cancelled) setClearanceItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingClearance(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCandidate?.student?.id]);

  const hasDues = clearanceItems.length > 0;
  const totalDuesAmount = clearanceItems.reduce((sum, item) => sum + item.amount, 0);

  const onIssue = () => {
    if (hasDues && overrideReason.trim().length < 20) {
      const err = 'Outstanding dues detected. A principal override reason of at least 20 characters is required to issue this TC.';
      const rest = fields.take({ error: err, fieldErrors: { overrideReason: err } });
      setIssueError(rest);
      if (rest) toast.error(rest);
      return;
    }

    const [boardCode, language] = template.split('|');
    const fd = new FormData();
    fd.set('enrolmentId', enrolmentId);
    fd.set('leavingDate', withdrawnOn ?? leavingDate);
    fd.set('reason', reason);
    fd.set('conduct', conduct);
    fd.set('boardCode', boardCode === ANY_BOARD ? '' : (boardCode ?? ''));
    fd.set('language', language ?? 'en');
    if (overrideReason.trim()) {
      fd.set('overrideReason', overrideReason.trim());
    }

    setIssueError(null);
    setLastIssued(null);
    startTransition(async () => {
      const result = await issueTransferCertificate(fd);
      if (result.error) {
        const rest = fields.take(result);
        setIssueError(rest);
        if (rest) toast.error(rest);
        return;
      }
      fields.reset();
      setLastIssued({ serialNo: result.serialNo!, downloadUrl: result.downloadUrl });
      toast.success(`Transfer Certificate ${result.serialNo} issued.`);
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4 pt-6">
          {templates.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="cert-issue-no-template">
              No Transfer Certificate template is active for your campus yet.{' '}
              <Link href="/certificates/templates" className="underline">
                Create one in Certificate Templates
              </Link>
              .
            </p>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="cert-issue-no-students">
              No enrolled or withdrawn student to issue a Transfer Certificate for.
            </p>
          ) : (
            <FieldErrorsScope fields={fields}>
              <div className="space-y-2">
                <Label htmlFor="cert-issue-student">Student</Label>
                <PersonPicker
                  id="cert-issue-student"
                  name="enrolmentId"
                  data-testid="cert-issue-student-trigger"
                  value={enrolmentId}
                  onValueChange={setEnrolmentId}
                  placeholder="Choose a student"
                  searchPlaceholder="Type a name, GR number or class…"
                  options={candidates.map((c) => ({ value: c.id, label: candidateLabel(c), testId: `cert-issue-student-${c.student?.gr_number}` }))}
                />
                {selectedCandidate && (
                  <p className="text-xs text-muted-foreground" data-testid="cert-issue-student-summary">
                    GR {selectedCandidate.student?.gr_number} · {selectedCandidate.class_level?.name_en}{' '}
                    {selectedCandidate.section?.name}
                  </p>
                )}
              </div>

              {/* FR-T04: Dues Clearance Gate */}
              {selectedCandidate && (
                <div className="rounded-lg border p-3.5 space-y-2.5 bg-muted/20" data-testid="clearance-gate-container">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground flex items-center gap-1.5">
                      Clearance Gate
                    </span>
                    {loadingClearance ? (
                      <span className="text-muted-foreground">Checking dues…</span>
                    ) : hasDues ? (
                      <Badge variant="destructive" dot data-testid="clearance-status-dues">
                        Dues Outstanding ({formatPkr(totalDuesAmount * 100)})
                      </Badge>
                    ) : (
                      <Badge variant="success" dot data-testid="clearance-status-cleared">
                        Dues Cleared
                      </Badge>
                    )}
                  </div>

                  {hasDues && (
                    <div className="space-y-3 pt-1">
                      <Alert variant="warning" className="py-2 px-3 text-xs" title="Unpaid Arrears Notice">
                        <div className="space-y-1.5 w-full">
                          <p className="text-muted-foreground">
                            This student has {clearanceItems.length} unpaid challan(s). Clearance is required before TC release or provide an authorized principal override below:
                          </p>
                          <div className="rounded border bg-background overflow-hidden">
                            <Table className="text-xs">
                              <TableHeader className="text-[11px]">
                                <TableRow>
                                  <TableHead>Challan / Item</TableHead>
                                  <TableHead>Amount</TableHead>
                                  <TableHead>Overdue</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {clearanceItems.map((item, idx) => (
                                  <TableRow key={idx} className="text-foreground">
                                    <TableCell>{item.description}</TableCell>
                                    <TableCell className="font-mono font-medium">{formatPkr(item.amount * 100)}</TableCell>
                                    <TableCell className="text-muted-foreground">{item.days_outstanding} day(s)</TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        </div>
                      </Alert>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="cert-issue-override" className="text-xs font-semibold text-foreground ">
                            Principal Clearance Override (Min 20 Characters)
                          </Label>
                          <span
                            className={`text-[11px] ${
                              overrideReason.trim().length >= 20 ? 'text-success font-medium' : 'text-muted-foreground'
                            }`}
                          >
                            {overrideReason.trim().length} / 20 chars
                          </span>
                        </div>
                        <Field>
                          <textarea
                            id="cert-issue-override"
                            name="overrideReason"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="State the reason for TC release without full clearance (e.g., Principal approved with signed parent affidavit and deferred installment plan)..."
                            className="w-full rounded-md border border-input bg-background p-2 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 min-h-[60px]"
                            data-testid="cert-issue-override-reason"
                          />
                        </Field>
                      </div>
                    </div>
                  )}

                  {!loadingClearance && !hasDues && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-success inline" />
                      All fee challans have been paid. No clearance override required.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="cert-issue-template">Certificate template</Label>
                <Select value={template} onValueChange={setTemplate}>
                  <SelectTrigger id="cert-issue-template" data-testid="cert-issue-template-trigger">
                    <SelectValue placeholder="Choose a template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={templateValue(t)} data-testid={`cert-issue-template-${t.board_code ?? 'any'}-${t.language}`}>
                        {templateLabel(t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="cert-issue-leaving-date">Date of leaving</Label>
                  {withdrawnOn ? (
                    <p id="cert-issue-leaving-date" className="rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="cert-issue-withdrawn-date">
                      {formatDatePk(withdrawnOn)} <span className="text-muted-foreground">(the date they were withdrawn)</span>
                    </p>
                  ) : (
                    <DatePicker
                      id="cert-issue-leaving-date"
                      name="leavingDate"
                      value={leavingDate}
                      onChange={setLeavingDate}
                      data-testid="cert-issue-leaving-date"
                    />
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cert-issue-conduct">Conduct</Label>
                  <Input
                    id="cert-issue-conduct"
                    name="conduct"
                    value={conduct}
                    onChange={(e) => setConduct(e.target.value)}
                    placeholder="Good"
                    data-testid="cert-issue-conduct"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="cert-issue-reason">Reason for leaving</Label>
                <Input
                  id="cert-issue-reason"
                  name="reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Family relocation"
                  data-testid="cert-issue-reason"
                />
              </div>

              <Button onClick={onIssue} disabled={pending || !enrolmentId || !template} data-testid="cert-issue-submit">
                {pending ? 'Issuing…' : 'Issue Transfer Certificate'}
              </Button>

              {issueError && (
                <p className="rounded-md border border-destructive/50 p-3 text-sm text-destructive" data-testid="cert-issue-error">
                  {issueError}
                </p>
              )}

              {lastIssued && (
                <div className="rounded-md border p-3 text-sm" data-testid="cert-issue-result">
                  Issued as <span className="font-mono">{lastIssued.serialNo}</span>.{' '}
                  {lastIssued.downloadUrl && (
                    <a className="underline" href={lastIssued.downloadUrl} data-testid="cert-issue-download-link">
                      Download PDF
                    </a>
                  )}
                </div>
              )}
            </FieldErrorsScope>
          )}
        </CardContent>
      </Card>

      <div>
        <h2 className="mb-2 text-lg font-medium">Issued Transfer Certificates</h2>
        {issued.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="cert-issue-register-empty">
            No Transfer Certificate has been issued yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Serial</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead>Issued</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Document</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {issued.map((r) => (
                  <TableRow key={r.id} className="last:border-0" data-testid={`cert-issue-row-${r.serial_no}`}>
                    <TableCell className="font-mono">{r.serial_no}</TableCell>
                    <TableCell>
                      {r.student?.name_en}
                      <span className="ml-2 text-xs text-muted-foreground">{r.student?.gr_number}</span>
                    </TableCell>
                    <TableCell>{formatDatePk(r.issued_at)}</TableCell>
                    <TableCell data-testid={`cert-issue-status-${r.serial_no}`}>
                      {r.status}
                      {r.revoke_reason && <span className="ml-2 text-xs text-muted-foreground">{r.revoke_reason}</span>}
                    </TableCell>
                    <TableCell>
                      {r.downloadUrl ? (
                        <a className="underline" href={r.downloadUrl} data-testid={`cert-issue-download-${r.serial_no}`}>
                          Download
                        </a>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {pager && <div className="mt-3">{pager}</div>}
      </div>
    </div>
  );
}
