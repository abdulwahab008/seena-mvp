'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { nudgeWorker } from '@/lib/worker-nudge';
import { paperScopeRequestSchema, type PaperRequestInput } from '@/lib/validation/exams';
import { unexpected } from '@/lib/observability/unexpected';
import { paperGeneratorAvailable } from '@/lib/exam-papers/generator';
import { PAPERS_NOT_AVAILABLE } from './availability';
import { withFieldErrors } from '@/lib/field-errors';

type Result = { error: string | null; id?: string };

function mapError(message: string): string {
  // The database words the untaught-chapter refusal exactly as the user should read it.
  if (message.includes('has not been taught yet')) return message;
  if (message.includes('OVERRIDE_REQUIRES_EXAM_CONTROLLER')) return 'Only an Exam Controller can include untaught chapters.';
  if (message.includes('UNITS_MUST_SHARE_ONE_SYLLABUS')) return 'Choose chapters of one class and subject.';
  if (message.includes('FORBIDDEN')) return 'You are not allowed to request papers for this campus.';
  return unexpected(message, 'exams/paper-scope');
}

export async function requestPaper(input: PaperRequestInput): Promise<Result> {
  // Asked for before anything is stored: a request that could only ever fail is not accepted.
  if (!paperGeneratorAvailable()) return { error: PAPERS_NOT_AVAILABLE };
  const p = paperScopeRequestSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('submit_exam_paper_request', {
    p_unit_ids: p.data.unitIds,
    p_title: p.data.title,
    p_section_id: p.data.sectionId || undefined,
    p_untaught_override: p.data.untaughtOverride ?? false,
  });
  if (error) return { error: mapError(error.message) };
  await nudgeWorker('/api/internal/exam-papers/run');
  revalidatePath('/exams/paper-scope');
  return { error: null, id: data as string };
}
