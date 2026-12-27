'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { OPENING_BALANCE_MESSAGES, parseOpeningBalances, type OpeningBalanceProblem, type OpeningBalanceRow } from '@/lib/opening-balance-import';
import { readSheetFile } from '@/lib/spreadsheet-file';
import { unexpected } from '@/lib/observability/unexpected';

const MAX_FILE_SIZE = 2 * 1024 * 1024;
const asOfSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the switch-over date.');
const rowsSchema = z.array(z.object({ row: z.number().int(), gr_number: z.string().min(1), amount_paisa: z.number().int().positive() })).min(1).max(5000);

export type BalanceCheck = { ready: number; totalPaisa: number; billingPeriod: string; rows: OpeningBalanceRow[]; problems: OpeningBalanceProblem[] };
type RpcResult = { ready: number; total_paisa: number; billing_period: string; failed: { row: number; gr_number: string; code: string }[] };

async function campusAndSession() {
  const supabase = await supabaseServer();
  const [{ data: campuses }, { data: sessions }] = await Promise.all([
    supabase.from('campus').select('id').eq('status', 'active').order('code'),
    supabase.from('academic_session').select('id, is_current, campus_id').eq('is_current', true),
  ]);
  const campus = await pickActiveCampus(campuses);
  return { supabase, campusId: campus?.id, sessionId: pickSessionForCampus(sessions, campus?.id)?.id };
}

function rpcError(message: string): string {
  if (message.includes('FORBIDDEN')) return 'Only the owner or accountant can bring fee balances over.';
  return unexpected(message, 'fees/opening-balances', 'Could not check the balances. Try again.');
}

/** Reads the file and checks every row against the students enrolled now. Saves nothing. */
export async function checkOpeningBalances(formData: FormData): Promise<{ error: string | null; check?: BalanceCheck }> {
  const file = formData.get('file');
  const asOf = asOfSchema.safeParse(formData.get('asOf'));
  if (!asOf.success) return { error: asOf.error.issues[0]!.message };
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose an Excel or CSV file.' };
  if (file.size > MAX_FILE_SIZE) return { error: 'The file is larger than 2 MB.' };

  const sheet = await readSheetFile(file);
  if (sheet.error !== null) return { error: sheet.error };
  const parsed = parseOpeningBalances(sheet.matrix);
  if (parsed.error !== null) return { error: parsed.error };
  if (parsed.rows.length === 0 && parsed.problems.length === 0) return { error: 'The file has no balances in it.' };

  const { supabase, campusId, sessionId } = await campusAndSession();
  if (!campusId || !sessionId) return { error: 'There is no current session for this campus.' };
  const { data, error } = await supabase.rpc('import_opening_balances', { p_campus_id: campusId, p_session_id: sessionId, p_as_of: asOf.data, p_rows: parsed.rows, p_commit: false });
  if (error) return { error: rpcError(error.message) };
  const r = data as RpcResult;
  const failedRows = new Set(r.failed.map((f) => f.row));
  return {
    error: null,
    check: {
      ready: r.ready,
      totalPaisa: r.total_paisa,
      billingPeriod: r.billing_period,
      rows: parsed.rows.filter((x) => !failedRows.has(x.row)),
      problems: [...parsed.problems, ...r.failed.map((f) => ({ row: f.row, gr_number: f.gr_number, message: OPENING_BALANCE_MESSAGES[f.code] ?? f.code }))].sort((a, b) => a.row - b.row),
    },
  };
}

/** Brings the checked balances over: one unpaid "Previous dues" challan each. */
export async function importOpeningBalances(asOfInput: string, rowsInput: unknown): Promise<{ error: string | null; created?: number; totalPaisa?: number; skipped?: number }> {
  const asOf = asOfSchema.safeParse(asOfInput);
  const rows = rowsSchema.safeParse(rowsInput);
  if (!asOf.success || !rows.success) return { error: 'Check the file again.' };
  const { supabase, campusId, sessionId } = await campusAndSession();
  if (!campusId || !sessionId) return { error: 'There is no current session for this campus.' };
  const { data, error } = await supabase.rpc('import_opening_balances', { p_campus_id: campusId, p_session_id: sessionId, p_as_of: asOf.data, p_rows: rows.data, p_commit: true });
  if (error) return { error: rpcError(error.message) };
  const r = data as RpcResult;
  revalidatePath('/fees/challans');
  revalidatePath('/fees/defaulters');
  return { error: null, created: r.ready, totalPaisa: r.total_paisa, skipped: r.failed.length };
}
