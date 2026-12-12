'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import {
  retentionCancelSchema,
  retentionHoldSchema,
  retentionPolicySchema,
  retentionReleaseSchema,
  type RetentionCancelInput,
  type RetentionHoldInput,
  type RetentionPolicyInput,
  type RetentionReleaseInput,
} from '@/lib/validation/school';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

type Result = { error: string | null };

function mapError(message: string): string {
  if (message.includes('RETENTION_PURGE_OFF')) return 'Purging is turned off for this school. Turn it on first.';
  if (message.includes('RETENTION_RUN_OPEN')) return 'A list is already open. Approve or cancel it before preparing another.';
  if (message.includes('RETENTION_RUN_LAPSED')) return 'This list is more than 21 days old and has lapsed. Prepare a new one.';
  if (message.includes('RETENTION_RUN_NOT_AWAITING')) return 'This list is no longer waiting for approval.';
  if (message.includes('RETENTION_RUN_CLOSED')) return 'This list is already finished or cancelled.';
  if (message.includes('RETENTION_RUN_NOT_FOUND')) return 'That list could not be found.';
  if (message.includes('TENANT_NOT_ACTIVE')) return 'The school is not active, so nothing can be purged.';
  if (message.includes('HOLD_EXISTS')) return 'This student already has a hold.';
  if (message.includes('HOLD_REASON_REQUIRED')) return 'Say why these records must be kept (at least 10 characters).';
  if (message.includes('HOLD_NOTE_REQUIRED')) return 'Say why the hold can end (at least 10 characters).';
  if (message.includes('HOLD_NOT_FOUND')) return 'That hold has already been released.';
  if (message.includes('STUDENT_NOT_FOUND')) return 'No student with that GR number.';
  if (message.includes('CANCEL_REASON_REQUIRED')) return 'Say why the list is being cancelled.';
  if (message.includes('RETENTION_YEARS_INVALID')) return 'Retention must be between 1 and 50 years.';
  if (message.includes('FORBIDDEN')) return 'Only an Owner or a Super Admin can do this. Retention periods are changed by a Super Admin.';
  return unexpected(message, 'settings/retention');
}

function refresh(runId?: string) {
  revalidatePath('/settings/retention');
  if (runId) revalidatePath(`/settings/retention/${runId}`);
}

export async function savePolicy(input: RetentionPolicyInput): Promise<Result> {
  const p = retentionPolicySchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_retention_policy', { p_category: p.data.category, p_years: p.data.years });
  if (error) return { error: mapError(error.message) };
  refresh();
  return { error: null };
}

// A dry run lists what a purge would do (counts per category, what is kept and why) and changes nothing.
export async function startDryRun(): Promise<Result> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('start_retention_run', { p_dry_run: true });
  if (error) return { error: mapError(error.message) };
  refresh();
  return { error: null };
}

// Off by default. Turning it off also cancels a list that is waiting or being carried out.
export async function setPurging(enabled: boolean): Promise<Result> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_retention_purge', { p_enabled: enabled === true });
  if (error) return { error: mapError(error.message) };
  refresh();
  return { error: null };
}

// Writes the list of what is due. Nothing on it is touched until someone approves it.
export async function prepareList(): Promise<Result & { runId: string | null }> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('start_retention_run', { p_dry_run: false });
  if (error) return { error: mapError(error.message), runId: null };
  refresh();
  return { error: null, runId: typeof data === 'string' ? data : null };
}

export async function approveList(runId: string): Promise<Result> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return { error: 'That list could not be found.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('approve_retention_run', { p_run_id: runId });
  if (error) return { error: mapError(error.message) };
  refresh(runId);
  return { error: null };
}

export async function cancelList(input: RetentionCancelInput): Promise<Result> {
  const p = retentionCancelSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('cancel_retention_run', { p_run_id: p.data.runId, p_reason: p.data.reason });
  if (error) return { error: mapError(error.message) };
  refresh(p.data.runId);
  return { error: null };
}

export async function placeHold(input: RetentionHoldInput): Promise<Result> {
  const p = retentionHoldSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  // A GR number is unique within a school, and row security shows this school's students only.
  const { data: student, error: findError } = await supabase.from('student').select('id').eq('gr_number', p.data.grNumber).maybeSingle();
  if (findError) return { error: mapError(findError.message) };
  if (!student) return { error: 'No student with that GR number.' };
  const { error } = await supabase.rpc('place_retention_hold', { p_student_id: student.id, p_reason: p.data.reason });
  if (error) return { error: mapError(error.message) };
  refresh();
  return { error: null };
}

export async function releaseHold(input: RetentionReleaseInput): Promise<Result> {
  const p = retentionReleaseSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('release_retention_hold', { p_hold_id: p.data.holdId, p_note: p.data.note });
  if (error) return { error: mapError(error.message) };
  refresh();
  return { error: null };
}
