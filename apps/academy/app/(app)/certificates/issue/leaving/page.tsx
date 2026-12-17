import { supabaseServer } from '@/lib/supabase/server';
import { certificateDownloadPath } from '@/lib/certificates/issue';
import { IssueLeavingCertificate, type LeaverOption, type LeavingIssued, type LeavingTemplate } from './leaving-form';
import { UnsignedNote } from '../unsigned-note';
import { frameRole } from '@/lib/frame';
import { allRows } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref, type PageWindow } from '@/lib/list-controls';

export const metadata = { title: 'Issue a School Leaving Certificate' };

// A PDF is printed from here, by a browser the server starts: allow it more than the platform's
// default time limit (pdf-routes.mjs).
export const maxDuration = 60;

// Mirrors issue_leaving_certificate()'s own role gate; the database enforces it.
const ISSUE_ROLES = ['super_admin', 'owner', 'principal', 'admissions_officer', 'exam_controller'];
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function IssueLeavingCertificatePage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();
  const canIssue = ISSUE_ROLES.includes(appUser?.app_role ?? 'none');

  let leavers: LeaverOption[] = [];
  let templates: LeavingTemplate[] = [];
  let issued: LeavingIssued[] = [];
  let window: PageWindow | null = null;

  if (canIssue) {
    const [{ data: enrolments }, { data: templateRows }, { rows: issueRows, window: issueWindow }] = await Promise.all([
      // Only Grade 10 and 12 enrolments of students who finished or were struck off: the database decides who is eligible.
      // In full, so the picker offers every one of them.
      allRows((from, to) =>
        supabase
          .from('enrolment')
          .select('id, student:student_id(name_en, gr_number, status), class_level!inner(code, name_en)')
          .in('class_level.code', ['10', '12'])
          .in('status', ['graduated', 'left', 'active'])
          .is('deleted_at', null)
          .order('joined_on', { ascending: false })
          .order('id')
          .range(from, to),
      ),
      supabase.from('certificate_template').select('id, board_code, language, version, title').eq('certificate_type', 'leaving').eq('status', 'active').order('board_code'),
      // The register, 50 to a page with a true total (audit UX-07); it was the latest 50.
      readPage(
        (from, to) =>
          supabase
            .from('certificate_issue')
            .select('id, serial_no, status, payload_snapshot, student:student_id(name_en, gr_number)', { count: 'exact' })
            .eq('certificate_type', 'leaving')
            .order('issued_at', { ascending: false })
            .order('id')
            .range(from, to),
        sp.page,
      ),
    ]);

    leavers = enrolments.map((e) => {
      const s = one(e.student);
      const c = one(e.class_level);
      return { id: e.id, label: `${s?.name_en ?? ''} (${s?.gr_number ?? ''}) · ${c?.name_en ?? ''} · ${(s?.status ?? '').replace('_', ' ')}` };
    });
    templates = (templateRows ?? []).map((t) => ({ value: `${t.board_code ?? '_any'}|${t.language}`, label: `${t.board_code ?? 'Any board'} · ${t.language === 'ur' ? 'اردو' : 'English'} · v${t.version} — ${t.title}` }));
    window = issueWindow;
    issued = issueRows.map((r) => ({
      id: r.id,
      serial_no: r.serial_no,
      status: r.status,
      student: `${one(r.student)?.name_en ?? ''} (${one(r.student)?.gr_number ?? ''})`,
      result: String((r.payload_snapshot as { values?: Record<string, string> } | null)?.values?.['leaving.result_status'] ?? ''),
      downloadUrl: r.status === 'issued' ? certificateDownloadPath(r.id) : null,
    }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Issue a School Leaving Certificate</h1>
        <p className="text-sm text-muted-foreground">
          For a student who completed Grade 10 or 12, on its own serial series (SLC). It prints the board, roll number, group and class from the exam registration; until the board result is imported it states “Result Awaited” rather than leaving a blank. Students leaving any other class need a Transfer Certificate.
        </p>
      </div>
      {canIssue && <UnsignedNote />}
      {!canIssue ? (
        <p className="text-sm text-muted-foreground" data-testid="slc-forbidden">
          Only an Owner, Super Admin, Principal, Admissions Officer or Exam Controller can issue certificates.
        </p>
      ) : (
        <IssueLeavingCertificate
          leavers={leavers}
          templates={templates}
          issued={issued}
          pager={window && <Pager window={window} hrefFor={(page) => listHref('/certificates/issue/leaving', sp, { page: page > 1 ? String(page) : undefined })} what="certificates" />}
        />
      )}
    </div>
  );
}
