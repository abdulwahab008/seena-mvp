'use server';

import { revalidatePath } from 'next/cache';
import { createSessionSchema, termsSchema } from '@/lib/validation/academic-setup';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

export type ActionState = { error: string | null };

function mapError(message: string): string {
  if (message.includes('SESSION_OVERLAP')) return 'This date range overlaps an existing session by more than 90 days.';
  if (message.includes('CAMPUS_NOT_FOUND')) return 'Campus not found.';
  if (message.includes('SESSION_NOT_FOUND')) return 'Session not found.';
  if (message.includes('SESSION_SWITCH_NEEDS_CONFIRM'))
    return 'Students have not all been moved to this school year yet. Check the figures and confirm the switch.';
  if (message.includes('TERM_LOCKED')) return 'Terms cannot be edited once results have been published for this session.';
  if (message.includes('TERM_COUNT_INVALID')) return 'Define between 1 and 4 terms.';
  if (message.includes('TERM_OUTSIDE_SESSION')) return 'Every term must fall within the session dates and end after it starts.';
  if (message.includes('TERM_OVERLAP')) return 'Terms must not overlap.';
  if (message.includes('TERM_WEIGHTAGE_SUM')) return 'Term weightages must sum to exactly 100.';
  if (message.includes('FORBIDDEN')) return 'You do not have permission to do that.';
  return unexpected(message, 'sessions', 'Something went wrong.');
}

export async function createSession(campusId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = createSessionSchema.safeParse({
    name: formData.get('name'),
    startsOn: formData.get('startsOn'),
    endsOn: formData.get('endsOn'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('create_academic_session', {
    p_campus_id: campusId,
    p_name: parsed.data.name,
    p_starts_on: parsed.data.startsOn,
    p_ends_on: parsed.data.endsOn,
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/sessions');
  return { error: null };
}

export type SwitchCheck = {
  needsConfirm: boolean;
  currentSessionName: string | null;
  studentsNotMoved: number;
  openRuns: number;
  targetSections: number;
};
export type MarkCurrentState = { error: string | null; check: SwitchCheck | null };

// Switching the current school year is checked first. When pupils have not been moved, a promotion
// run is still open or the new year has no sections, nothing is changed and the caller gets the
// figures to show; the switch goes ahead only when it is asked again with `confirm`.
export async function markCurrent(sessionId: string, confirm = false): Promise<MarkCurrentState> {
  const supabase = await supabaseServer();

  if (!confirm) {
    const { data, error: checkError } = await supabase.rpc('session_switch_check', { p_session_id: sessionId });
    if (checkError) return { error: mapError(checkError.message), check: null };
    const c = data as {
      needs_confirm: boolean;
      current_session_name: string | null;
      students_not_moved: number;
      open_runs: number;
      target_sections: number;
    };
    if (c.needs_confirm) {
      return {
        error: null,
        check: {
          needsConfirm: true,
          currentSessionName: c.current_session_name,
          studentsNotMoved: c.students_not_moved,
          openRuns: c.open_runs,
          targetSections: c.target_sections,
        },
      };
    }
  }

  const { error } = await supabase.rpc('set_current_session', { p_session_id: sessionId, p_confirm: confirm });
  if (error) return { error: mapError(error.message), check: null };

  revalidatePath('/sessions');
  return { error: null, check: null };
}

export async function saveTerms(sessionId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const raw = formData.get('terms');
  const parsed = termsSchema.safeParse({ terms: raw ? JSON.parse(raw as string) : [] });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_academic_terms', {
    p_session_id: sessionId,
    p_terms: parsed.data.terms.map((t) => ({ name: t.name, starts_on: t.startsOn, ends_on: t.endsOn, weightage: t.weightage })),
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/sessions');
  return { error: null };
}
