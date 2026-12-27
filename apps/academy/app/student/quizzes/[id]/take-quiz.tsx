'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useForm } from 'react-hook-form';
import { startQuiz, submitQuiz, type StartedQuiz } from '../actions';
import { Button } from '@/components/ui/button';
import { t, type Lang } from '@/lib/i18n/messages';

export function TakeQuiz({ quizId, lang }: { quizId: string; lang: Lang }) {
  const [quiz, setQuiz] = useState<StartedQuiz | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ score: number; maxScore: number } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const { register, handleSubmit } = useForm<Record<string, string>>();

  useEffect(() => {
    let active = true;
    startQuiz(quizId).then(
      (r) => {
        if (!active) return;
        if (r.quiz) setQuiz(r.quiz);
        else setError(r.error ?? t(lang, 'student.quiz.unavailable'));
      },
      () => { if (active) setError(t(lang, 'student.quiz.unavailable')); },
    );
    return () => { active = false; };
  }, [quizId, lang]);

  useEffect(() => {
    if (!quiz || result || error) return;
    const tick = () => setLeft(Math.max(0, Math.round((Date.parse(quiz.ends_at) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [quiz, result, error]);

  const onSubmit = handleSubmit((values) =>
    startTransition(async () => {
      if (!quiz) return;
      const answers = quiz.questions.map((q) => (values[q.id] === undefined || values[q.id] === null ? -1 : Number(values[q.id])));
      const r = await submitQuiz(quizId, answers);
      if (r.error) setError(r.error);
      else setResult({ score: r.score!, maxScore: r.maxScore! });
    }),
  );

  if (result) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold">{t(lang, 'student.quiz.submitted')}</h1>
        <p className="text-lg" data-testid="quiz-score">
          {t(lang, 'student.quiz.scored', { score: String(result.score), max: String(result.maxScore) })}
        </p>
        <Link href="/student/quizzes" className="text-primary underline">
          {t(lang, 'student.quiz.back')}
        </Link>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-destructive">
          {error}
        </p>
        <Link href="/student/quizzes" className="text-primary underline">
          {t(lang, 'student.quiz.back')}
        </Link>
      </div>
    );
  }
  if (!quiz) return <p className="text-sm text-muted-foreground">{t(lang, 'student.quiz.loading')}</p>;

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{quiz.title}</h1>
        {left !== null && (
          <span className={left < 60 ? 'font-medium text-destructive' : 'text-muted-foreground'} role="timer">
            {t(lang, 'student.quiz.left', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
          </span>
        )}
      </div>
      {quiz.questions.map((q, i) => (
        <fieldset key={q.id} className="space-y-2 rounded-md border p-3">
          <legend className="px-1 font-medium">
            {i + 1}. {q.prompt} <span className="text-xs text-muted-foreground">{t(lang, 'student.quiz.marks', { marks: String(q.marks) })}</span>
          </legend>
          {q.options.map((o, oi) => (
            <label key={oi} className="flex items-center gap-2 text-sm">
              <input type="radio" value={oi} {...register(q.id)} /> {o}
            </label>
          ))}
        </fieldset>
      ))}
      {left === 0 && <p role="alert" className="text-destructive">{t(lang, 'student.quiz.timeUp')}</p>}
      <Button type="submit" disabled={pending || left === 0}>
        {t(lang, 'student.quiz.submit')}
      </Button>
    </form>
  );
}
