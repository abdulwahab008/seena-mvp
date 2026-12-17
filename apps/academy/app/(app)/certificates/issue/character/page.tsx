import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref, type PageWindow } from '@/lib/list-controls';
import { certificateDownloadPath } from '@/lib/certificates/issue';
import { IssueCharacterCertificate, type IssuedRow, type StudentRow, type TemplateOption } from './issue-character-certificate';
import { UnsignedNote } from '../unsigned-note';
import { frameRole } from '@/lib/frame';

export const metadata = { title: 'Issue a Character Certificate' };

// A PDF is printed from here, by a browser the server starts: allow it more than the platform's
// default time limit (pdf-routes.mjs).
export const maxDuration = 60;

// Matches cert_issue_campus_scope and issue_character_certificate()'s own
// role gate in 20260731890000_character_certificate_issuance.sql; the
// database is what actually enforces it.
const ISSUE_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer'];

// ?student=<id> opens the form on that student (the link on a student's own page).
export default async function IssueCharacterCertificatePage({ searchParams }: { searchParams: Promise<{ student?: string; page?: string }> }) {
  const sp = await searchParams;
  const linkedStudentId = sp.student;
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role ?? 'none';
  const canIssue = ISSUE_ROLES.includes(role);

  let students: StudentRow[] = [];
  let issued: IssuedRow[] = [];
  let window: PageWindow | null = null;
  let templates: TemplateOption[] = [];

  if (canIssue) {
    const [{ data: studentRows }, { rows: issueRows, window: issueWindow }, { data: templateRows }] = await Promise.all([
      // Every student on the books, not only the enrolled ones: a Character
      // Certificate is asked for precisely by the ones who have left.
      // Soft-deleted records are excluded (FR-A15), as the issuing function
      // refuses them anyway.
      allRows((from, to) => supabase.from('student').select('id, name_en, gr_number, status').is('deleted_at', null).order('name_en').order('id').range(from, to)),
      // The register, 50 to a page with a true total (audit UX-07); it was the latest 50.
      readPage(
        (from, to) =>
          supabase
            .from('certificate_issue')
            .select('id, serial_no, status, issued_at, pdf_path, revoke_reason, payload_snapshot, student:student_id(name_en, gr_number)', { count: 'exact' })
            .eq('certificate_type', 'character')
            .order('issued_at', { ascending: false })
            .order('id')
            .range(from, to),
        sp.page,
      ),
      supabase
        .from('certificate_template')
        .select('id, board_code, language, version, title')
        .eq('certificate_type', 'character')
        .eq('status', 'active')
        .order('board_code'),
    ]);

    students = (studentRows ?? []) as StudentRow[];
    templates = (templateRows ?? []) as TemplateOption[];

    window = issueWindow;
    const rows = issueRows as unknown as Omit<IssuedRow, 'downloadUrl'>[];
    // FR-T09: through the verifying route, not a signed bucket URL. A link
    // straight to storage is a link that hands over whatever the object
    // currently contains, which is exactly what the digest check exists to
    // catch.
    issued = rows.map((r) => ({ ...r, downloadUrl: r.status === 'issued' ? certificateDownloadPath(r.id) : null }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Issue a Character Certificate</h1>
        <p className="text-sm text-muted-foreground">
          States the student&apos;s conduct and the period they actually attended, taken from their enrolment
          history rather than from today&apos;s date. Issuable to a student who has already left, on its own serial
          series, and as often as one is asked for.
        </p>
      </div>

      {canIssue && <UnsignedNote />}
      {!canIssue ? (
        <p className="text-sm text-muted-foreground" data-testid="cc-issue-forbidden">
          Only an Owner, Super Admin, Principal or Admissions Officer can issue certificates.
        </p>
      ) : (
        <IssueCharacterCertificate
          students={students}
          issued={issued}
          templates={templates}
          initialStudentId={linkedStudentId}
          pager={window && <Pager window={window} hrefFor={(page) => listHref('/certificates/issue/character', sp, { page: page > 1 ? String(page) : undefined })} what="certificates" />}
        />
      )}
    </div>
  );
}
