import { TakeQuiz } from './take-quiz';

export const metadata = { title: 'Quiz' };

export default async function TakeQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TakeQuiz quizId={id} />;
}
