import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { NoChild } from '../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.results');

/**
 * FR-J08 AC1's parent-facing half.
 *
 * The page is deliberately thin. Everything a parent may see about a withheld
 * result is one sentence — "Result withheld — please contact the accounts
 * office" — and fn_portal_term_result() is what decides whether that sentence
 * or the marks come back. The amount outstanding, the cut-off and the
 * threshold are NOT on this page and are not in the payload: they are an
 * accounts-office conversation, and a portal that prints a family's arrears
 * publishes them to whoever borrows the phone.
 *
 * The child selector and the enrolment query are /portal/timetable's,
 * unchanged — a parent with two children picks between them the same way on
 * every portal screen.
 */
type SearchParams = { child?: string; enrolment?: string; term?: string };

type Child = { enrolmentId: string; studentId: string; studentName: string; sectionLabel: string };

type PortalTermResult = {
  /** Which terms this child sat — exam_term has no parent-facing RLS policy
   *  and should not grow one, so the list arrives with the result. */
  terms: { exam_term_id: string; name: string }[];
  exam_term_id: string | null;
  exam_term_name: string | null;
  is_withheld: boolean;
  message: string | null;
  subjects: {
    subject_name: string;
    obtained: number | null;
    max_marks: number | null;
    pct: number | null;
    grade_label: string | null;
    is_pass: boolean | null;
    is_blocked: boolean;
  }[];
};

export default async function PortalResultsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();

  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  const children: Child[] = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return {
        enrolmentId: e.id,
        studentId: student.id,
        studentName: student.name_en,
        sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
      };
    })
    .filter((c): c is Child => !!c);

  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId }, await rememberedChildId());

  const { data } = child
    ? await supabase.rpc('fn_portal_term_result', {
        p_enrolment_id: child.enrolmentId,
        p_exam_term_id: params.term ?? undefined,
      })
    : { data: null };
  const result = data as unknown as PortalTermResult | null;
  const termRows = result?.terms ?? [];

  const { data: cardRows } = child ? await supabase.rpc('fn_portal_report_cards', { p_enrolment_id: child.enrolmentId }) : { data: null };
  const card = (cardRows ?? []).find((c) => c.exam_term_id === result?.exam_term_id) ?? null;

  return (
    <div className="space-y-6">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'results.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'results.intro')}{' '}
          <Link href="/portal/results/trend" className="underline" data-testid="results-trend-link">
            {t(lang, 'results.trendLink')}
          </Link>{' '}
          ·{' '}
          <Link href="/portal/results/mastery" className="underline" data-testid="results-mastery-link">
            {t(lang, 'results.masteryLink')}
          </Link>{' '}
          ·{' '}
          <Link href="/portal/results/transcripts" className="underline" data-testid="results-transcripts-link">
            {t(lang, 'results.transcriptsLink')}
          </Link>
        </p>
      </div>

      {children.length === 0 ? (
        <NoChild />
      ) : (
        <>
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="results-child-selector">
              {children.map((c) => (
                <Link
                  key={c.enrolmentId}
                  href={childHref('/portal/results', c.studentId)}
                  data-testid={`results-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    c.enrolmentId === child?.enrolmentId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {termRows.length > 1 && child && (
            <div className="flex flex-wrap gap-2" data-testid="results-term-selector">
              {termRows.map((term) => (
                <Link
                  key={term.exam_term_id}
                  href={childHref('/portal/results', child.studentId, { term: term.exam_term_id })}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    term.exam_term_id === result?.exam_term_id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {term.name}
                </Link>
              ))}
            </div>
          )}

          {card && (
            <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="portal-report-card">
              {card.under_review && (
                <p className="rounded bg-warning-muted p-2 font-medium text-foreground" role="status" data-testid="card-under-review">
                  {t(lang, 'results.underReview')}
                </p>
              )}
              {card.revised_on && (
                <p className="text-muted-foreground" data-testid="card-revised-on">
                  {t(lang, 'results.revisedOn', { date: String(card.revised_on), no: String(card.revision_no) })}
                </p>
              )}
              <a className="underline-offset-2 hover:underline" href={`/api/report-cards/${card.report_card_id}/download`} data-testid="card-download">
                {t(lang, 'results.downloadCard')}
              </a>
            </div>
          )}

          {!result ? (
            <p className="text-sm text-muted-foreground" data-testid="portal-result-empty">
              {t(lang, 'results.none')}.
            </p>
          ) : result.is_withheld ? (
            <p className="rounded-md border border-destructive p-4 text-sm text-destructive" data-testid="portal-result-withheld">
              {result.message}
            </p>
          ) : result.subjects.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="portal-result-empty">
              {result.exam_term_name ? t(lang, 'results.noneForTerm', { term: result.exam_term_name }) : t(lang, 'results.none')}.
            </p>
          ) : (
            <Table data-testid="portal-result-table">
              <TableHeader className="text-start">
                <TableRow>
                  <TableHead className="text-start">{t(lang, 'results.col.subject')}</TableHead>
                  <TableHead className="text-start">{t(lang, 'results.col.marks')}</TableHead>
                  <TableHead className="text-start">%</TableHead>
                  <TableHead className="text-start">{t(lang, 'results.col.grade')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.subjects.map((s) => (
                  <TableRow key={s.subject_name} data-testid={`portal-result-${s.subject_name}`}>
                    <TableCell className="font-medium">{s.subject_name}</TableCell>
                    <TableCell>
                      {s.obtained ?? '—'} / {s.max_marks ?? '—'}
                    </TableCell>
                    <TableCell>{s.pct === null ? '—' : Number(s.pct).toFixed(2)}</TableCell>
                    <TableCell>{s.grade_label ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </div>
  );
}
