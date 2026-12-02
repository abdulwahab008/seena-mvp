'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { libraryErrorMessage } from '@/lib/library';

type Result = { error: string | null; amountPaisa?: number };

const uuid = z.string().uuid();

export async function settleFines(borrowerId: string, receiptNo?: string): Promise<Result> {
  if (!uuid.safeParse(borrowerId).success) return { error: 'Invalid borrower.' };
  const supabase = await supabaseServer();

  let receiptId: string | undefined;
  const raw = receiptNo?.trim().toUpperCase();
  if (raw) {
    const no = /^\d+$/.test(raw) ? `RCP-${raw.padStart(8, '0')}` : raw;
    // Receipt numbers run per campus, so look only on the campus the fines belong to.
    const { data: fines } = await supabase.from('library_fine').select('campus_id').eq('borrower_id', borrowerId).eq('status', 'outstanding');
    const campusIds = [...new Set((fines ?? []).map((f) => f.campus_id))];
    const { data: receipts } = await supabase.from('fee_receipt').select('id').eq('receipt_no', no).in('campus_id', campusIds);
    if (!receipts?.length) return { error: `No receipt ${no} found on this campus.` };
    if (receipts.length > 1) return { error: `Receipt ${no} exists on more than one campus. Settle each campus's fines separately.` };
    receiptId = receipts[0]!.id;
  }

  const { data, error } = await supabase.rpc('settle_library_fines', { p_borrower_id: borrowerId, p_receipt_id: receiptId });
  if (error) return { error: libraryErrorMessage(error.message) };
  revalidatePath('/library/fines');
  return { error: null, amountPaisa: Number(data) };
}

export async function waiveFines(borrowerId: string, reason: string): Promise<Result> {
  if (!uuid.safeParse(borrowerId).success) return { error: 'Invalid borrower.' };
  if (reason.trim().length < 5) return { error: 'Give a reason of at least 5 characters.' };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('waive_library_fines', { p_borrower_id: borrowerId, p_reason: reason.trim() });
  if (error) {
    if (error.message.includes('REASON_REQUIRED')) return { error: 'Give a reason of at least 5 characters.' };
    return { error: libraryErrorMessage(error.message) };
  }
  revalidatePath('/library/fines');
  return { error: null, amountPaisa: Number(data) };
}
