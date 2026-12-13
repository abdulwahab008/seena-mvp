'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

function message(m: string) {
  if (m.includes('FORBIDDEN')) return 'You do not have permission to do this.';
  if (m.includes('DATE_IN_PAST')) return 'The promised date cannot be in the past.';
  if (m.includes('MORE_THAN_OWED')) return 'That is more than the student owes now.';
  if (m.includes('ENROLMENT_NOT_FOUND')) return 'That student has no enrolment here.';
  if (m.includes('COMMITMENT_NOT_FOUND')) return 'That promise no longer exists.';
  if (m.includes('WRITE_OFF_ALREADY_PENDING')) return 'A write-off for this student is already waiting for the owner.';
  if (m.includes('WRITE_OFF_SELF_APPROVAL')) return 'You asked for this write-off, so someone else has to decide it.';
  if (m.includes('WRITE_OFF_NOT_PENDING')) return 'This write-off has already been decided.';
  if (m.includes('WRITE_OFF_NOT_FOUND')) return 'That write-off no longer exists.';
  if (m.includes('DECISION_NOTE_REQUIRED')) return 'Say why it is rejected, in a few words.';
  if (m.includes('DAY_CLOSED') || m.includes('PERIOD_LOCKED')) return 'The books for that date are closed.';
  return unexpected(m, 'fees/commitments', 'Something went wrong. Try again.');
}

function refresh() {
  revalidatePath('/fees/commitments');
  revalidatePath('/fees/defaulters');
  revalidatePath('/dashboard');
}

const commitmentSchema = z.object({
  enrolmentId: z.string().uuid(),
  promisedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  amountRupees: z.coerce.number().positive('Enter the amount').max(10_000_000),
  note: z.string().trim().max(300),
});

export async function addFeeCommitment(input: unknown): Promise<{ error: string | null }> {
  const p = commitmentSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('add_fee_commitment', {
    p_enrolment_id: p.data.enrolmentId,
    p_promised_date: p.data.promisedDate,
    p_amount_paisa: Math.round(p.data.amountRupees * 100),
    p_note: p.data.note || undefined,
  });
  if (error) return { error: message(error.message) };
  refresh();
  return { error: null };
}

const statusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['kept', 'broken', 'cancelled']),
});

export async function setFeeCommitmentStatus(
  id: string,
  status: string,
): Promise<{ error: string | null }> {
  const p = statusSchema.safeParse({ id, status });
  if (!p.success) return { error: 'Check the form.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_fee_commitment_status', {
    p_id: p.data.id,
    p_status: p.data.status,
  });
  if (error) return { error: message(error.message) };
  refresh();
  return { error: null };
}

const writeOffSchema = z.object({
  enrolmentId: z.string().uuid(),
  amountRupees: z.coerce.number().positive('Enter the amount').max(10_000_000),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
});

/**
 * The owner's write-off is applied at once. A principal's is a request: nothing is taken off the
 * ledger until the owner approves it, and `waiting` tells the screen to say so.
 */
export async function writeOffBadDebt(input: unknown): Promise<{ error: string | null; waiting?: boolean }> {
  const p = writeOffSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { data: id, error } = await supabase.rpc('write_off_bad_debt', {
    p_enrolment_id: p.data.enrolmentId,
    p_amount_paisa: Math.round(p.data.amountRupees * 100),
    p_reason: p.data.reason,
  });
  if (error) return { error: message(error.message) };
  const { data: row } = await supabase.from('fee_bad_debt').select('status').eq('id', id as string).maybeSingle();
  refresh();
  return { error: null, waiting: row?.status === 'pending' };
}

const decideSchema = z.object({
  id: z.string().uuid(),
  approve: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

export async function decideBadDebtWriteOff(input: unknown): Promise<{ error: string | null }> {
  const p = decideSchema.safeParse(input);
  if (!p.success) return { error: 'Check the form.' };
  if (!p.data.approve && (p.data.note ?? '').length < 5) return { error: 'Say why it is rejected, in a few words.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('decide_bad_debt_write_off', {
    p_write_off_id: p.data.id,
    p_approve: p.data.approve,
    p_note: p.data.note || undefined,
  });
  if (error) return { error: message(error.message) };
  refresh();
  return { error: null };
}
