import { NoChild } from '../../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { summaryLine, type MasterySheet } from '@/lib/exams/mastery';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('mastery.title');

/**
 * FR-J07 for parents: their own child's chapters, weakest first. The RPC checks
 * the child belongs to the signed-in guardian, and a paper entered as one total
 * is explained rather than shown as an empty chart.
 */
type SearchParams = { child?: string; enrolment?: string };

export default async function PortalMasteryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student_id, student:student_id(name_en)')
    .eq('status', 'active')
    .eq('is_current', true);
  const children = (enrolments ?? []).map((e) => ({ id: e.id, studentId: e.student_id, name: (Array.isArray(e.student) ? e.student[0] : e.student)?.name_en ?? '' }));
  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.id }, await rememberedChildId());
  const { data } = child ? await supabase.rpc('fn_topic_mastery_sheet', { p_enrolment_id: child.id }) : { data: null };
  const sheet = data as unknown as MasterySheet | null;

  return (
    <div className="space-y-6">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'mastery.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(lang, 'mastery.intro')}{' '}
          <Link href="/portal/results" className="underline">
            {t(lang, 'common.backToResults')}
          </Link>
        </p>
      </div>
      {children.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {children.map((c) => (
            <Link
              key={c.id}
              href={childHref('/portal/results/mastery', c.studentId)}
              className={`rounded-full border px-3 py-1 text-sm ${c.id === child?.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
            >
              {c.name}
            </Link>
          ))}
        </div>
      )}
      {!sheet ? (
        <NoChild />
      ) : (
        <div className="space-y-3" data-testid="portal-mastery">
          {sheet.has_breakdown && <p className="text-sm font-medium" data-testid="portal-mastery-summary">{summaryLine(sheet.topics)}</p>}
          {sheet.topics.map((topic) => (
            <p key={`${topic.subject_name}-${topic.topic_tag}`} className="text-sm">
              {topic.subject_name} · {topic.topic_tag} · {topic.pct === null ? '—' : `${Math.round(Number(topic.pct))}%`}
              {topic.low_confidence && <span className="ms-2 text-xs text-muted-foreground">{t(lang, 'mastery.lowConfidence')}</span>}
            </p>
          ))}
          {sheet.uncaptured.map((u) => (
            <p key={u.exam_subject_id} className="text-sm text-muted-foreground" data-testid="portal-uncaptured">
              {t(lang, u.reason === 'no_question_scheme' ? 'mastery.noScheme' : 'mastery.noMarks', { subject: u.subject_name, term: u.term_name })}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
