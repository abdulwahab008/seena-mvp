import { z } from 'zod';

// A legacy or incomplete quiz can return null for the question aggregate.
// Only expose fields needed to take the quiz.
export const startedQuiz = z.object({
  title: z.string().trim().min(1),
  ends_at: z.string().datetime({ offset: true }),
  questions: z
    .array(
      z.object({
        id: z.string().uuid(),
        prompt: z.string().trim().min(1),
        options: z.array(z.string().trim().min(1)).min(2).max(6),
        marks: z.number().int().positive(),
      }),
    )
    .min(1),
});

export type StartedQuiz = z.infer<typeof startedQuiz>;
