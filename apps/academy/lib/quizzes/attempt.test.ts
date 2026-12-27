import { expect, it } from 'vitest';
import { startedQuiz } from './attempt';

const question = { id: 'aca5c568-f4bb-4003-8e3a-6d4a366835d2', prompt: 'Which is even?', options: ['3', '4'], marks: 2 };
const quiz = { title: 'Numbers', ends_at: '2026-12-26T08:15:00+00:00', questions: [question] };

it('returns only the fields a student needs for an attempt', () => {
  expect(startedQuiz.parse({ ...quiz, questions: [{ ...question, correct_index: 1 }] })).toEqual(quiz);
});

it('rejects empty quizzes, unreadable choices and missing deadlines', () => {
  for (const questions of [null, [], [{ ...question, options: null }], [{ ...question, options: [''] }]]) {
    expect(startedQuiz.safeParse({ ...quiz, questions }).success).toBe(false);
  }
  expect(startedQuiz.safeParse({ ...quiz, ends_at: '' }).success).toBe(false);
});
