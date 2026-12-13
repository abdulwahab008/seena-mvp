'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';

export type PtmSlot = { slot_id: string; teacher_id: string; teacher_name: string; starts_at: string; duration_min: number; available: boolean; mine: boolean };
export type BookResult = { ok: boolean; message: string | null; code?: string; slots?: PtmSlot[]; error?: string | null };

const id = z.string().uuid();

// The database answers a lost race or a closed booking with a code; the parent reads it in their language.
const BOOKING_REFUSALS = { not_open: 'ptm.errNotOpen', cutoff_passed: 'ptm.errCutoff', slot_taken: 'ptm.errTaken', pair_already_booked: 'ptm.errPair' } as const;

export async function bookSlot(slotId: string, studentId: string): Promise<BookResult> {
  const lang = await getLang();
  if (!id.safeParse(slotId).success || !id.safeParse(studentId).success) return { ok: false, message: t(lang, 'ptm.errChoice') };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('book_ptm_slot', { p_slot_id: slotId, p_student_id: studentId });
  if (error) {
    if (error.message.includes('TEACHER_NOT_FOR_STUDENT') || error.message.includes('FORBIDDEN')) return { ok: false, message: t(lang, 'ptm.errForbidden') };
    return { ok: false, message: unexpected(error.message, 'portal/ptm', t(lang, 'common.tryAgain')) };
  }
  const r = data as { ok: boolean; code?: string; message?: string; slots?: PtmSlot[] };
  revalidatePath('/portal/ptm');
  const refusal = r.code && r.code in BOOKING_REFUSALS ? BOOKING_REFUSALS[r.code as keyof typeof BOOKING_REFUSALS] : 'ptm.errBook';
  return { ok: r.ok, code: r.code, message: r.ok ? null : t(lang, refusal), slots: r.slots };
}

export async function cancelBooking(bookingId: string): Promise<{ error: string | null }> {
  const lang = await getLang();
  if (!id.safeParse(bookingId).success) return { error: t(lang, 'ptm.errCancel') };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('cancel_ptm_booking', { p_booking_id: bookingId });
  if (error) return { error: t(lang, 'ptm.errCancel') };
  revalidatePath('/portal/ptm');
  return { error: null };
}

export async function joinWaitlist(slotId: string, studentId: string): Promise<{ error: string | null }> {
  const lang = await getLang();
  if (!id.safeParse(slotId).success || !id.safeParse(studentId).success) return { error: t(lang, 'ptm.errChoice') };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('join_ptm_waitlist', { p_slot_id: slotId, p_student_id: studentId });
  if (error) return { error: t(lang, 'ptm.errWaitlist') };
  revalidatePath('/portal/ptm');
  return { error: null };
}
