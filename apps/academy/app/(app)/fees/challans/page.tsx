import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { ChallanGenerator, type BatchErrorRow, type BatchRow, type ClassChoice, type PrintPlan } from './challan-generator';
import { ChallanList, CHALLAN_SORTS, CHALLAN_SORT_KEYS, DEFAULT_CHALLAN_SORT, type ChallanRow } from './challan-list';
import { planChallanPrint } from '@/lib/challan/print-plan';
import { Foldaway } from '@/components/ui/foldaway';
import { ChallanTemplateForm, type ChallanTemplateData } from './challan-template-form';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { Button } from '@/components/ui/button';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { Pager } from '@/components/ui/list-controls';
import { listHref, pageWindow, parseSort, sortParam, type PageWindow } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { frameCampuses, frameRole } from '@/lib/frame';

export const metadata = { title: 'Monthly challans' };

type ChallanQueryRow = {
  id: string;
  challan_no: string;
  billing_period: string;
  gross_paisa: number;
  concession_paisa: number;
  arrears_paisa: number;
  arrears_source: { enrolment_id: string; session_id: string; amount_paisa: number }[];
  net_paisa: number;
  status: string;
  due_date: string;
  student: { name_en: string; gr_number: string } | null;
  enrolment: { class_section: { name: string; class_level: { name_en: string } | null } | null } | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 50;
const STATUSES = { unpaid: 'Unpaid', part_paid: 'Part paid', paid: 'Paid', cancelled: 'Cancelled' } as const;
type Status = keyof typeof STATUSES;

type Search = { print?: string; class?: string; section?: string; month?: string; status?: string; q?: string; sort?: string; page?: string };

export default async function ChallansPage({ searchParams }: { searchParams: Promise<Search> }) {
  const supabase = await supabaseServer();
  const sp = await searchParams;

  // Audit UX-07: the list is filtered, sorted and paged from the address, in place of the latest 100.
  const sort = parseSort(sp.sort, CHALLAN_SORT_KEYS, DEFAULT_CHALLAN_SORT);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : '';
  const status = sp.status && sp.status in STATUSES ? (sp.status as Status) : '';
  const q = (sp.q ?? '').trim().slice(0, 60);
  const filtered = Boolean(month || status || q);
  const listParams = { month, status, q, sort: sp.sort };
  const sortHref = (order: string) => listHref('/fees/challans', listParams, { sort: order === sortParam(DEFAULT_CHALLAN_SORT) ? undefined : order, page: undefined });
  const pageHref = (p: number) => listHref('/fees/challans', listParams, { page: p > 1 ? String(p) : undefined });
  let pager: PageWindow = pageWindow(0, PAGE_SIZE, 1);

  const [{ data: campuses }, { data: sessions }] = await Promise.all([
    frameCampuses(),
    supabase.from('academic_session').select('id, is_current, campus_id').eq('is_current', true).order('starts_on', { ascending: false }),
  ]);

  const campus = (await pickActiveCampus(campuses));
  // Each campus has its own current session; the first one found may belong to another campus.
  const session = pickSessionForCampus(sessions, campus?.id);

  let batch: BatchRow = null;
  let batchErrors: BatchErrorRow[] = [];
  let challans: ChallanRow[] = [];
  let template: ChallanTemplateData = null;
  let canConfigureTemplate = false;
  // Audit FIN-13: challans can be generated and printed for one class or one section.
  let classes: ClassChoice[] = [];
  // The batch PDF sends the browser back here with ?print=YYYY-MM when a month has more challans
  // than one file takes; the screen then lists one file per class, or per section.
  let printPlan: PrintPlan = null;

  if (campus && session) {
    const { data: sectionRows } = await supabase
      .from('class_section')
      .select('id, name, class_level:class_level_id(id, name_en, ordinal)')
      .eq('campus_id', campus.id)
      .eq('session_id', session.id)
      .order('name');
    const byClass = new Map<string, ClassChoice & { ordinal: number }>();
    for (const row of (sectionRows ?? []) as unknown as { id: string; name: string; class_level: { id: string; name_en: string; ordinal: number } | null }[]) {
      if (!row.class_level) continue;
      const entry = byClass.get(row.class_level.id) ?? { id: row.class_level.id, name: row.class_level.name_en, ordinal: row.class_level.ordinal, sections: [] };
      entry.sections.push({ id: row.id, name: row.name });
      byClass.set(row.class_level.id, entry);
    }
    classes = [...byClass.values()].sort((a, b) => a.ordinal - b.ordinal).map(({ id, name, sections }) => ({ id, name, sections }));

    if (sp.print && /^\d{4}-\d{2}$/.test(sp.print)) {
      const classLevelId = sp.class && UUID.test(sp.class) ? sp.class : undefined;
      const sectionId = sp.section && UUID.test(sp.section) ? sp.section : undefined;
      const { data: groupRows } = await supabase.rpc('challan_print_groups', { p_campus_id: campus.id, p_period: `${sp.print}-01` });
      const groups = (groupRows ?? []).map((r) => ({
        classLevelId: r.class_level_id,
        className: r.class_name,
        sectionId: r.section_id,
        sectionName: r.section_name,
        challans: Number(r.challans),
      }));
      printPlan = { period: sp.print, classLevelId, sectionId, files: planChallanPrint(groups, { classLevelId, sectionId }) };
    }

    const { data: batchRow } = await supabase
      .from('fee_challan_batch')
      .select('id, billing_period, generated_count, skipped_count, failed_count')
      .eq('campus_id', campus.id)
      .eq('session_id', session.id)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (batchRow) {
      batch = {
        id: batchRow.id,
        billingPeriod: batchRow.billing_period,
        generatedCount: batchRow.generated_count,
        skippedCount: batchRow.skipped_count,
        failedCount: batchRow.failed_count,
      };

      const { data: errRows } = await supabase.from('fee_challan_batch_error').select('id, reason').eq('batch_id', batchRow.id);
      batchErrors = errRows ?? [];
    }

    // What was typed is a challan number when some challan of this session starts with it
    // (numbers are twelve digits, printed on the slip); otherwise it is a student's name or GR
    // number, matched through the challan's student.
    let byNumber = false;
    if (q && /^[A-Za-z0-9-]+$/.test(q)) {
      const { count: numbered } = await supabase
        .from('fee_challan')
        .select('id', { count: 'exact', head: true })
        .eq('campus_id', campus.id)
        .eq('session_id', session.id)
        .ilike('challan_no', `${q}%`);
      byNumber = (numbered ?? 0) > 0;
    }
    const byStudent = Boolean(q) && !byNumber;
    const columns: string = `id, challan_no, billing_period, gross_paisa, concession_paisa, arrears_paisa, arrears_source, net_paisa, status, due_date, student:student_id${byStudent ? '!inner' : ''}(name_en, gr_number), enrolment:enrolment_id(class_section:section_id(name, class_level:class_level_id(name_en)))`;
    // Built afresh for each read: a page past the end is read again as page 1 and then the last.
    const readChallans = (from: number, to: number) => {
      let list = supabase.from('fee_challan').select(columns, { count: 'exact' }).eq('campus_id', campus.id).eq('session_id', session.id);
      if (month) {
        // A month runs from its first day to the first day of the next (a challan's period is
        // normally the 1st, but nothing in the table requires it).
        const y = Number(month.slice(0, 4));
        const m = Number(month.slice(5, 7));
        const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
        list = list.gte('billing_period', `${month}-01`).lt('billing_period', next);
      }
      if (status) list = list.eq('status', status);
      if (byNumber) list = list.ilike('challan_no', `${q}%`);
      if (byStudent) {
        // Only letters, digits, spaces and . ' - reach the filter, inside quotes, so nothing typed
        // can change what the filter says.
        const words = q.replace(/[^\p{L}\p{N} .'-]/gu, ' ').replace(/\s+/g, ' ').trim();
        list = words
          ? list.or(`name_en.ilike."*${words}*",gr_number.ilike."${words}*"`, { referencedTable: 'student' })
          : list.eq('id', '00000000-0000-0000-0000-000000000000');
      }
      // The challan number breaks ties, so a row keeps its place from one page to the next.
      let ordered = list.order(CHALLAN_SORTS[sort.key], { ascending: sort.dir === 'asc' });
      if (sort.key !== 'no') ordered = ordered.order('challan_no');
      return ordered.range(from, to);
    };
    const read = await readPage(readChallans, sp.page, PAGE_SIZE);
    pager = read.window;
    const challanRawRows = read.rows;

    const challanRows = (challanRawRows ?? []) as unknown as ChallanQueryRow[];

    // FR-K24 AC4: arrears carried from a PRIOR session is attributed to it
    // by name. Same-session carry-forward needs no label — it is just last
    // month, on the session the reader is already looking at.
    const priorSessionIds = [
      ...new Set(
        challanRows.flatMap((c) => c.arrears_source.map((s) => s.session_id)).filter((id) => id !== session.id),
      ),
    ];
    const sessionNames = new Map<string, string>();
    if (priorSessionIds.length > 0) {
      const { data: priorSessions } = await supabase.from('academic_session').select('id, name').in('id', priorSessionIds);
      for (const s of priorSessions ?? []) sessionNames.set(s.id, s.name);
    }

    challans = challanRows.map((c) => ({
      id: c.id,
      challanNo: c.challan_no,
      billingPeriod: c.billing_period,
      grossPaisa: c.gross_paisa,
      concessionPaisa: c.concession_paisa,
      arrearsPaisa: c.arrears_paisa,
      arrearsFrom: c.arrears_source
        .filter((s) => s.session_id !== session.id)
        .map((s) => ({ sessionName: sessionNames.get(s.session_id) ?? s.session_id, amountPaisa: s.amount_paisa })),
      netPaisa: c.net_paisa,
      status: c.status,
      dueDate: c.due_date,
      studentName: c.student?.name_en ?? 'Unknown student',
      grNumber: c.student?.gr_number ?? '—',
      classSection: [c.enrolment?.class_section?.class_level?.name_en, c.enrolment?.class_section?.name].filter(Boolean).join(' · ') || '—',
    }));

    const { data: templateRow } = await supabase
      .from('challan_template')
      .select('bank_name, bank_account_title, bank_account_no, footer_note_en')
      .eq('campus_id', campus.id)
      .maybeSingle();
    template = templateRow
      ? {
          bankName: templateRow.bank_name,
          bankAccountTitle: templateRow.bank_account_title,
          bankAccountNo: templateRow.bank_account_no,
          footerNoteEn: templateRow.footer_note_en,
        }
      : null;

    const { data: appUser } = await frameRole();
    canConfigureTemplate = appUser?.app_role === 'super_admin' || appUser?.app_role === 'owner';
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Monthly challans</h1>
        <p className="text-sm text-muted-foreground">
          Generate a challan for every enrolled student for a billing month, or for one class or section. Running a month again skips
          challans that already exist.
        </p>
      </div>
      {campus && session ? (
        <>
          {canConfigureTemplate && (
            <Foldaway title="Challan bank details" hint={template ? 'Filled in' : 'Not filled in yet'} startOpen={!template} data-testid="challan-bank-details">
              <p className="mb-3 text-sm text-muted-foreground">Printed on the bank, school and student copies of every challan for this campus.</p>
              <ChallanTemplateForm campusId={campus.id} template={template} />
            </Foldaway>
          )}
          <ChallanGenerator
            campusId={campus.id}
            sessionId={session.id}
            batch={batch}
            batchErrors={batchErrors}
            classes={classes}
            printPlan={printPlan}
            // Audit UX-03. ?class=…&section=… alone (the class fee report's link) opens the
            // generator on that class; anything that is not one of this campus's is ignored.
            initialClassId={classes.some((c) => c.id === sp.class) ? sp.class : undefined}
            initialSectionId={classes.find((c) => c.id === sp.class)?.sections.some((s) => s.id === sp.section) ? sp.section : undefined}
          />
          <section className="space-y-3" aria-labelledby="challan-list-title">
            <h2 id="challan-list-title" className="text-lg font-medium">
              Challans this session
            </h2>
            <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border p-3 text-sm print:hidden" data-testid="challan-filters">
              {sp.sort && <input type="hidden" name="sort" value={sortParam(sort)} />}
              <input
                name="q"
                defaultValue={q}
                placeholder="Challan no, student name or GR number"
                aria-label="Find a challan"
                className="h-9 min-w-64 flex-1 rounded-md border bg-background px-3"
                data-testid="challan-search"
              />
              <Button type="submit" size="sm">
                Find
              </Button>
              <input type="month" name="month" defaultValue={month} aria-label="Month" className="h-9 rounded-md border bg-background px-2" data-testid="challan-month" />
              <select name="status" defaultValue={status} aria-label="Status" className="h-9 rounded-md border bg-background px-2" data-testid="challan-status">
                <option value="">All statuses</option>
                {Object.entries(STATUSES).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              {filtered && (
                <Link href="/fees/challans" className="h-9 px-2 leading-9 text-muted-foreground underline">
                  Clear
                </Link>
              )}
              <AutoSubmit />
            </form>
            <ChallanList challans={challans} sort={sort} sortHref={sortHref} filtered={filtered} />
            <Pager window={pager} hrefFor={pageHref} what={pager.total === 1 ? 'challan' : 'challans'} />
          </section>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No active campus or current session found.</p>
      )}
    </div>
  );
}
