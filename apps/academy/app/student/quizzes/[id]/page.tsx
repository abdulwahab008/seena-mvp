import { TakeQuiz } from './take-quiz';
import { getLang } from '@/lib/i18n/server';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.quizzes');

export default async function TakeQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TakeQuiz quizId={id} lang={await getLang()} />;
}
