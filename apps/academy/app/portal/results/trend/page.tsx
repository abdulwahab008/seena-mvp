import { NoChild } from '../../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { groupTrend } from '@/lib/exams/trend';
import { SubjectTrendChart, type TrendWords } from '@/components/subject-trend-chart';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('trend.title');

/**
 * FR-J06. A child's subject performance across terms against the section
 * average.
 *
 * Reads v_student_subject_trend, whose rows follow subject_result's RLS: a
 * parent gets their own child's points and the aggregate section average, and
 * nothing that identifies another student. The averages were materialised when
 * the papers were locked, so opening this on results day is an indexed read,
 * not a computation.
 */
type SearchParams = { child?: string; enrolment?: string };

export default async function PortalTrendPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();

  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  const children = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return { enrolmentId: e.id, studentId: student.id, studentName: student.name_en, sectionLabel: `${level?.name_en ?? ''} · ${section.name}` };
    })
    .filter((c): c is { enrolmentId: string; studentId: string; studentName: string; sectionLabel: string } => !!c);

  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId }, await rememberedChildId());

  const { data: rows } = child
    ? await supabase
        .from('v_student_subject_trend')
        .select(
          'subject_id, subject_name, exam_term_id, term_name, term_sequence, pct, section_avg_pct, comparison_suppressed, comparison_note',
        )
        .eq('enrolment_id', child.enrolmentId)
    : { data: [] };
  const trends = groupTrend(rows ?? []);

  const words: TrendWords = {
    direction: { improving: t(lang, 'trend.improving'), slipping: t(lang, 'trend.slipping'), steady: t(lang, 'trend.steady'), single: t(lang, 'trend.single') },
    chartLabel: (subject) => t(lang, 'trend.chartLabel', { subject }),
    term: t(lang, 'trend.col.term'),
    sectionAverage: t(lang, 'trend.col.sectionAvg'),
    suppressed: (note) => t(lang, 'trend.suppressed', { note }),
  };

  return (
    <div className="space-y-6">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'trend.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'trend.intro')}{' '}
          <Link href="/portal/results" className="underline">
            {t(lang, 'common.backToResults')}
          </Link>
        </p>
      </div>

      {children.length === 0 ? (
        <NoChild />
      ) : (
        <>
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="trend-child-selector">
              {children.map((c) => (
                <Link
                  key={c.enrolmentId}
                  href={childHref('/portal/results/trend', c.studentId)}
                  className={`rounded-full border px-3 py-1 text-sm ${
                    c.enrolmentId === child?.enrolmentId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {trends.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="trend-empty">
              {t(lang, 'trend.empty', { name: child?.studentName ?? '' })}
            </p>
          ) : (
            <div className="space-y-8" data-testid="trend-list">
              {trends.map((trend) => (
                <SubjectTrendChart key={trend.subjectId} trend={trend} ownLabel={t(lang, 'trend.own')} words={words} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
