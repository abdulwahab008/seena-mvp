'use server';

import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';
import { startedQuiz, type StartedQuiz } from '@/lib/quizzes/attempt';

export type { StartedQuiz };

// In the student's own language, like the pages.
function message(lang: Lang, m: string) {
  if (m.includes('ALREADY_SUBMITTED')) return t(lang, 'student.quiz.alreadySubmitted');
  if (m.includes('QUIZ_NOT_OPEN')) return t(lang, 'student.quiz.notOpen');
  if (m.includes('TIME_UP')) return t(lang, 'student.quiz.timeUp');
  return t(lang, 'student.quiz.unavailable');
}

export async function startQuiz(quizId: string): Promise<{ error: string | null; quiz?: StartedQuiz }> {
  const lang = await getLang();
  if (!z.string().uuid().safeParse(quizId).success) return { error: t(lang, 'student.quiz.unavailable') };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('start_quiz_attempt', { p_quiz_id: quizId });
  if (error) return { error: message(lang, error.message) };
  const parsed = startedQuiz.safeParse(data);
  if (!parsed.success) return { error: t(lang, 'student.quiz.incomplete') };
  return { error: null, quiz: parsed.data };
}

export async function submitQuiz(quizId: string, answers: number[]): Promise<{ error: string | null; score?: number; maxScore?: number }> {
  const p = z.object({ quizId: z.string().uuid(), answers: z.array(z.number().int().min(-1).max(5)).max(500) }).safeParse({ quizId, answers });
  const lang = await getLang();
  if (!p.success) return { error: t(lang, 'student.quiz.badAnswers') };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('submit_quiz_attempt', { p_quiz_id: quizId, p_answers: answers });
  if (error) return { error: message(lang, error.message) };
  const r = data as { score: number; max_score: number };
  return { error: null, score: r.score, maxScore: r.max_score };
}
