'use server';

import { z } from 'zod';
import { frameActor } from '@/lib/frame';
import { revalidatePath } from 'next/cache';
import { lookupChallanSchema, collectCashPaymentSchema, printReceiptSchema } from '@/lib/validation/fees';
import { supabaseServer } from '@/lib/supabase/server';
import {
  IMPERSONATION_WRITE_BLOCKED_MESSAGE,
  isImpersonationWriteBlocked,
  recordBlockedWrite,
} from '@/lib/impersonation';
import { withFieldErrors } from '@/lib/field-errors';

export type LookupResult = {
  error: string | null;
  challanId?: string;
  studentName?: string;
  grNumber?: string;
  netPaisa?: number;
  outstandingPaisa?: number;
  /** Of what is due now: this challan's own unpaid part, earlier unpaid dues, and late fee. */
  ownDuePaisa?: number;
  arrearsDuePaisa?: number;
  lateFeePaisa?: number;
  status?: string;
};

type LookupResponse = {
  challan_id: string;
  student_name: string;
  gr_number: string;
  net_paisa: number;
  outstanding_paisa: number;
  own_due_paisa?: number;
  arrears_due_paisa?: number;
  late_fee_paisa?: number;
  status: string;
};

// FR-K17: scanning (or typing) a challan barcode resolves the student and
// pre-fills the amount with what is due now: this challan, earlier unpaid dues and late fee,
// worked out today (audit FIN-04), not the arrears that were printed on the challan.
export async function lookupChallan(_prev: LookupResult, formData: FormData): Promise<LookupResult> {
  const parsed = lookupChallanSchema.safeParse({ challanNo: formData.get('challanNo') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('lookup_challan_for_counter', { p_challan_no: parsed.data.challanNo });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to use the cash counter.' };
    if (error.message.includes('CHALLAN_NOT_FOUND')) return { error: 'No challan found for that number.' };
    if (error.message.includes('CHALLAN_NUMBER_SHARED'))
      return { error: 'Two unpaid challans carry this number (it was issued before numbers were made unique). Open the student from Students and take the payment from their fee tab.' };
    return { error: 'Could not look up that challan.' };
  }

  const result = data as LookupResponse;
  return {
    error: null,
    challanId: result.challan_id,
    studentName: result.student_name,
    grNumber: result.gr_number,
    netPaisa: result.net_paisa,
    outstandingPaisa: result.outstanding_paisa,
    ownDuePaisa: result.own_due_paisa ?? result.outstanding_paisa,
    arrearsDuePaisa: result.arrears_due_paisa ?? 0,
    lateFeePaisa: result.late_fee_paisa ?? 0,
    status: result.status,
  };
}

export type CollectResult = { error: string | null; receiptId?: string; receiptNo?: string; isReplay?: boolean; uncertain?: boolean };

type CollectResponse = { receipt_id: string; receipt_no: string; payment_id: string; is_replay: boolean };

export async function collectCashPayment(_prev: CollectResult, formData: FormData): Promise<CollectResult> {
  const parsed = collectCashPaymentSchema.safeParse({
    challanId: formData.get('challanId'),
    amountRupees: formData.get('amountRupees'),
    mode: formData.get('mode'),
    clientIdempotencyKey: formData.get('clientIdempotencyKey'),
    referenceNo: formData.get('referenceNo') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('collect_cash_payment', {
    p_challan_id: parsed.data.challanId,
    p_amount_paisa: Math.round(parsed.data.amountRupees * 100),
    p_client_idempotency_key: parsed.data.clientIdempotencyKey,
    p_mode: parsed.data.mode,
    p_reference_no: parsed.data.referenceNo,
  });
  if (error) {
    // FR-A16 AC3. The BEFORE trigger raised and took the whole transaction
    // with it, so nothing it wrote survived — the durable security_event has
    // to come from a second call, and this error path is the only place that
    // knows the attempt happened. See §5 of the FR-A16 migration header.
    if (isImpersonationWriteBlocked(error.message)) {
      await recordBlockedWrite(supabase, 'fee_payment', 'collect_cash_payment');
      return { error: IMPERSONATION_WRITE_BLOCKED_MESSAGE };
    }
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to collect payments.' };
    if (error.message.includes('CHALLAN_NOT_FOUND')) return { error: 'Challan not found.' };
    if (error.message.includes('COUNTER_SESSION_REQUIRED')) return { error: 'Open a counter session first.' };
    if (error.message.includes('COUNTER_SESSION_CLOSED')) return { error: 'That counter session is closed. Record this against a session that is open.' };
    return { error: 'Could not collect the payment.', uncertain: !error.code || !/^[A-Z0-9]{5}$/.test(error.code) };
  }

  revalidatePath('/fees/challans');
  const result = data as CollectResponse;
  return { error: null, receiptId: result.receipt_id, receiptNo: result.receipt_no, isReplay: result.is_replay };
}

// Never call the printing RPC to check a payment. It consumes the original copy.
// Both the exact key and the family prefix are generated UUIDs, never free text.
export async function checkPayment(key: string, family: boolean) {
  const actor = await frameActor();
  if (!actor || !['super_admin', 'owner', 'accountant'].includes(actor.role) || !z.string().uuid().safeParse(key).success) return null;
  const db = await supabaseServer();
  const query = db.from('fee_receipt')
    .select('receipt_no, voided_at, payment:fee_payment!inner(amount_paisa, reversed_at, collected_by)')
    .eq('tenant_id', actor.tenantId)
    .eq('payment.collected_by', actor.userId);
  const { data, error } = await (family ? query.like('client_idempotency_key', key + ':%') : query.eq('client_idempotency_key', key));
  if (error || !data) return null;
  return data.map(row => ({
    number: row.receipt_no,
    amount: row.payment.amount_paisa,
    voided: Boolean(row.voided_at || row.payment.reversed_at),
  }));
}

export type PrintResult = {
  error: string | null;
  receiptNo?: string;
  studentName?: string;
  grNumber?: string;
  amountWords?: string;
  amountPaisa?: number;
  postPaymentOutstandingPaisa?: number;
  printedCount?: number;
  isDuplicate?: boolean;
};

type PrintResponse = {
  receipt_no: string;
  student_name: string;
  gr_number: string;
  amount_words: string;
  amount_paisa: number;
  post_payment_outstanding_paisa: number;
  printed_count: number;
  is_duplicate: boolean;
};

// FR-K17: every call — first print or reprint — logs who and when;
// the second+ call is watermarked as a duplicate.
export async function printReceipt(_prev: PrintResult, formData: FormData): Promise<PrintResult> {
  const parsed = printReceiptSchema.safeParse({ receiptId: formData.get('receiptId') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('print_receipt', { p_receipt_id: parsed.data.receiptId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to print receipts.' };
    if (error.message.includes('RECEIPT_NOT_FOUND')) return { error: 'Receipt not found.' };
    if (error.message.includes('RECEIPT_CANCELLED')) return { error: 'This receipt was cancelled when its payment was reversed. It cannot be printed again.' };
    return { error: 'Could not print the receipt.' };
  }

  const result = data as PrintResponse;
  return {
    error: null,
    receiptNo: result.receipt_no,
    studentName: result.student_name,
    grNumber: result.gr_number,
    amountWords: result.amount_words,
    amountPaisa: result.amount_paisa,
    postPaymentOutstandingPaisa: result.post_payment_outstanding_paisa,
    printedCount: result.printed_count,
    isDuplicate: result.is_duplicate,
  };
}

export type FindReceiptResult = { error: string | null; matches?: { id: string; campusName: string }[] };

// Receipt numbers run per campus, so the same number can exist on two campuses.
export async function findReceipt(receiptNo: string): Promise<FindReceiptResult> {
  const raw = receiptNo.trim().toUpperCase();
  if (!raw) return { error: 'Enter a receipt number.' };
  const no = /^\d+$/.test(raw) ? `RCP-${raw.padStart(8, '0')}` : raw;

  const supabase = await supabaseServer();
  const { data, error } = await supabase.from('fee_receipt').select('id, campus:campus_id(name)').eq('receipt_no', no);
  if (error) return { error: 'Could not look up that receipt.' };
  if (!data.length) return { error: `No receipt ${no} found.` };
  return { error: null, matches: data.map((r) => ({ id: r.id, campusName: r.campus?.name ?? '' })) };
}
