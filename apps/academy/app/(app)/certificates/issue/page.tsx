import { supabaseServer } from '@/lib/supabase/server';
import { certificateDownloadPath } from '@/lib/certificates/issue';
import { IssueTransferCertificate, type CandidateRow, type IssuedRow, type TemplateOption } from './issue-transfer-certificate';
import { UnsignedNote } from './unsigned-note';
import { frameRole } from '@/lib/frame';
import { allRows } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref, type PageWindow } from '@/lib/list-controls';

export const metadata = { title: 'Issue a Transfer Certificate' };

// A PDF is printed from here, by a browser the server starts: allow it more than the platform's
// default time limit (pdf-routes.mjs).
export const maxDuration = 60;

// Matches cert_issue_campus_scope and issue_transfer_certificate()'s own
// role gate in 20260731880000_transfer_certificate_issuance.sql; the
// database is what actually enforces it.
const ISSUE_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer'];

const CANDIDATE_COLUMNS =
  'id, status, left_on, student:student_id(id, name_en, gr_number), class_level:class_level_id(name_en), section:section_id(name)';

// ?student=<id> opens the form on that student (the link on a student's own page).
export default async function IssueCertificatePage({ searchParams }: { searchParams: Promise<{ student?: string; page?: string }> }) {
  const sp = await searchParams;
  const linkedStudentId = sp.student;
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role ?? 'none';
  const canIssue = ISSUE_ROLES.includes(role);

  let candidates: CandidateRow[] = [];
  let issued: IssuedRow[] = [];
  let templates: TemplateOption[] = [];
  let initialEnrolmentId = '';
  let window: PageWindow | null = null;

  if (canIssue) {
    const linked = /^[0-9a-f-]{36}$/i.test(linkedStudentId ?? '') ? linkedStudentId! : null;
    const [{ data: enrolmentRows }, { data: withdrawnRows }, { data: linkedRows }, { rows: issueRows, window: issueWindow }, { data: templateRows }] = await Promise.all([
      // Both lists in full, so the picker offers every enrolled student and every withdrawn one
      // still without a certificate.
      allRows((from, to) => supabase.from('enrolment').select(CANDIDATE_COLUMNS).eq('status', 'active').is('deleted_at', null).eq('is_current', true).order('id').range(from, to)),
      // Students who were withdrawn first and have no certificate yet: the class each one left
      // from (app.fn_withdrawn_enrolment_id), most recent leavers first.
      allRows((from, to) =>
        supabase.from('enrolment').select(CANDIDATE_COLUMNS).eq('status', 'left').is('deleted_at', null).is('tc_issued_at', null).eq('is_withdrawn_from', true).order('left_on', { ascending: false }).order('id').range(from, to),
      ),
      // The student a link names, read on their own so the form opens on them.
      linked
        ? supabase
            .from('enrolment')
            .select(CANDIDATE_COLUMNS)
            .eq('student_id', linked)
            .is('deleted_at', null)
            .is('tc_issued_at', null)
            .or('is_current.eq.true,is_withdrawn_from.eq.true')
            .limit(1)
        : Promise.resolve({ data: [] as never[] }),
      // The register, 50 to a page with a true total (audit UX-07); it was the latest 50.
      readPage(
        (from, to) =>
          supabase
            .from('certificate_issue')
            .select('id, serial_no, status, issued_at, pdf_path, revoke_reason, student:student_id(name_en, gr_number)', { count: 'exact' })
            .eq('certificate_type', 'transfer')
            .order('issued_at', { ascending: false })
            .order('id')
            .range(from, to),
        sp.page,
      ),
      supabase
        .from('certificate_template')
        .select('id, board_code, language, version, title')
        .eq('certificate_type', 'transfer')
        .eq('status', 'active')
        .order('board_code'),
    ]);

    const linkedRow = ((linkedRows ?? []) as unknown as CandidateRow[])[0] ?? null;
    const listed = [...((enrolmentRows ?? []) as unknown as CandidateRow[]), ...((withdrawnRows ?? []) as unknown as CandidateRow[])];
    candidates = linkedRow && !listed.some((c) => c.id === linkedRow.id) ? [linkedRow, ...listed] : listed;
    initialEnrolmentId = linkedRow?.id ?? '';
    templates = (templateRows ?? []) as TemplateOption[];
    window = issueWindow;

    const rows = (issueRows ?? []) as unknown as Omit<IssuedRow, 'downloadUrl'>[];
    // FR-T09: through the verifying route, not a signed bucket URL. A link
    // straight to storage is a link that hands over whatever the object
    // currently contains, which is exactly what the digest check exists to
    // catch.
    issued = rows.map((r) => ({ ...r, downloadUrl: r.status === 'issued' ? certificateDownloadPath(r.id) : null }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Issue a Transfer Certificate</h1>
        <p className="text-sm text-muted-foreground">
          A TC carries the student&apos;s GR number, dates, conduct and last class passed, takes its serial from the
          campus register and takes the student off the roster from the leaving date. A student who was already
          withdrawn can be given one too; it carries the leaving date of the withdrawal. One original per enrolment.
        </p>
      </div>

      {canIssue && <UnsignedNote />}
      {!canIssue ? (
        <p className="text-sm text-muted-foreground" data-testid="cert-issue-forbidden">
          Only an Owner, Super Admin, Principal or Admissions Officer can issue certificates.
        </p>
      ) : (
        <IssueTransferCertificate
          candidates={candidates}
          issued={issued}
          templates={templates}
          initialEnrolmentId={initialEnrolmentId}
          pager={window && <Pager window={window} hrefFor={(page) => listHref('/certificates/issue', sp, { page: page > 1 ? String(page) : undefined })} what="certificates" />}
        />
      )}
    </div>
  );
}
