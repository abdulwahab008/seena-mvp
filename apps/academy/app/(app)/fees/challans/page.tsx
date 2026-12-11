import { supabaseServer } from '@/lib/supabase/server';
import { ChallanGenerator, type ChallanRow, type BatchErrorRow, type BatchRow, type ClassChoice, type PrintPlan } from './challan-generator';
import { planChallanPrint } from '@/lib/challan/print-plan';
import { ChallanTemplateForm, type ChallanTemplateData } from './challan-template-form';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';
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

export default async function ChallansPage({ searchParams }: { searchParams: Promise<{ print?: string; class?: string; section?: string }> }) {
  const supabase = await supabaseServer();
  const sp = await searchParams;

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

    const { data: challanRawRows } = await supabase
      .from('fee_challan')
      .select(
        'id, challan_no, billing_period, gross_paisa, concession_paisa, arrears_paisa, arrears_source, net_paisa, status, due_date, student:student_id(name_en, gr_number), enrolment:enrolment_id(class_section:section_id(name, class_level:class_level_id(name_en)))',
      )
      .eq('campus_id', campus.id)
      .eq('session_id', session.id)
      .order('created_at', { ascending: false })
      .limit(100);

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
            <div className="space-y-2">
              <h2 className="text-lg font-medium">Challan bank details</h2>
              <p className="text-sm text-muted-foreground">Printed on the bank, school and student copies of every challan for this campus.</p>
              <ChallanTemplateForm campusId={campus.id} template={template} />
            </div>
          )}
          <ChallanGenerator
            campusId={campus.id}
            sessionId={session.id}
            batch={batch}
            batchErrors={batchErrors}
            challans={challans}
            classes={classes}
            printPlan={printPlan}
            // Audit UX-03. ?class=…&section=… alone (the class fee report's link) opens the
            // generator on that class; anything that is not one of this campus's is ignored.
            initialClassId={classes.some((c) => c.id === sp.class) ? sp.class : undefined}
            initialSectionId={classes.find((c) => c.id === sp.class)?.sections.some((s) => s.id === sp.section) ? sp.section : undefined}
          />
          <LatestOnlyNote shown={challans.length} limit={100} what="challans. Find any other from the student's page or the fee counter" />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No active campus or current session found.</p>
      )}
    </div>
  );
}
