import Link from '@/components/app-link';
import { ListChecks } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimePk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.quizzes');

export default async function StudentQuizzesPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();
  const { data: quizzes } = await supabase.rpc('my_quizzes');
  const now = Date.now();

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">{t(lang, 'nav.quizzes')}</h1>
        <p className="text-sm text-muted-foreground">{t(lang, 'student.quiz.intro')}</p>
      </div>
      {(quizzes ?? []).length === 0 && <EmptyState icon={ListChecks} title={t(lang, 'student.quiz.none')} description={t(lang, 'student.quiz.noneHint')} />}
      <ul className="space-y-2">
        {(quizzes ?? []).map((q) => {
          const open = now >= Date.parse(q.opens_at) && now <= Date.parse(q.closes_at);
          return (
            <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3" data-testid="student-quiz">
              <div>
                <p className="font-medium">{q.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t(lang, 'student.quiz.line', { questions: String(q.questions), minutes: String(q.duration_min), when: formatDateTimePk(q.closes_at) })}
                </p>
              </div>
              {q.submitted ? (
                <Badge variant="success" data-testid="student-quiz-score">
                  {q.score} / {q.max_score}
                </Badge>
              ) : open ? (
                <Link href={`/student/quizzes/${q.id}`} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
                  {t(lang, 'student.quiz.start')}
                </Link>
              ) : (
                <Badge variant="outline">{now < Date.parse(q.opens_at) ? t(lang, 'student.quiz.opens', { when: formatDateTimePk(q.opens_at) }) : t(lang, 'student.quiz.closed')}</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
