'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import {
  IMPERSONATION_WRITE_BLOCKED_MESSAGE,
  isImpersonationWriteBlocked,
  recordBlockedWrite,
} from '@/lib/impersonation';
import { positionError, reportCardError, resultReleaseError, subjectResultError, withholdError } from '@/lib/exams/errors';
import type { SubjectResultSheet } from '@/lib/exams/result-query';
import type { PositionSheet } from '@/lib/exams/position-query';
import type { WithholdSheet, WithholdSyncResult } from '@/lib/exams/withhold-query';
import type { ReportCardSheet } from '@/lib/exams/report-card-query';
import { renderAndStoreReportCard, type ReservedReportCard } from '@/lib/report-cards/render';
import { advanceReportCardBatch as advanceBatch } from '@/lib/report-cards/batch';
import type { ReportCardBatch } from '@/lib/exams/report-card-batch-query';
import {
  computePositionsSchema,
  computeSubjectResultSchema,
  generateReportCardSchema,
  latestReportCardBatchSchema,
  raiseWithholdSchema,
  releaseWithholdSchema,
  reportCardBatchSchema,
  reportCardSheetSchema,
  retryReportCardBatchSchema,
  setRankPolicySchema,
  setWithholdThresholdSchema,
  startReportCardBatchSchema,
  syncFeeWithholdsSchema,
  withholdSheetSchema,
} from '@/lib/validation/exams';
import { withFieldErrors } from '@/lib/field-errors';

/**
 * Audit ACAD-04. Results reach parents and students only once a section is released.
 * The database decides who may release and which sections are ready.
 */
export type ReleaseRow = {
  section_id: string;
  class_name: string;
  section_name: string;
  candidates: number;
  with_result: number;
  is_ready: boolean;
  is_stale: boolean;
  released_at: string | null;
  released_by_name: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function readReleaseBoard(examTermId: string): Promise<{ error: string | null; rows?: ReleaseRow[] }> {
  if (!UUID.test(examTermId)) return { error: 'Invalid input.' };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('exam_result_release_board', { p_exam_term_id: examTermId });
  if (error) return { error: resultReleaseError(error.message, error.details) };
  return { error: null, rows: (data ?? []) as ReleaseRow[] };
}

export async function releaseResults(examTermId: string, sectionIds: string[] | null): Promise<{ error: string | null; released?: number }> {
  if (!UUID.test(examTermId) || (sectionIds !== null && (sectionIds.length === 0 || !sectionIds.every((id) => UUID.test(id))))) {
    return { error: 'Invalid input.' };
  }
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('release_exam_results', {
    p_exam_term_id: examTermId,
    ...(sectionIds ? { p_section_ids: sectionIds } : {}),
  });
  if (error) return { error: resultReleaseError(error.message, error.details) };
  revalidatePath('/exams/results');
  return { error: null, released: (data as number | null) ?? 0 };
}

export async function withdrawResultRelease(examTermId: string, sectionId: string): Promise<{ error: string | null }> {
  if (!UUID.test(examTermId) || !UUID.test(sectionId)) return { error: 'Invalid input.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('withdraw_exam_result_release', { p_exam_term_id: examTermId, p_section_id: sectionId });
  if (error) return { error: resultReleaseError(error.message, error.details) };
  revalidatePath('/exams/results');
  return { error: null };
}

/**
 * FR-J02. Two calls, and the split is the requirement's:
 *
 *   readResultSheet()      shows what has already been computed, including
 *                          whether a break-glass edit has made it stale;
 *   computeSubjectResults() is the explicit recompute, and the only thing on
 *                          this screen that writes.
 *
 * Ordinary computation is not either of these — approving the last paper of a
 * section fires trg_enqueue_result_compute and the results are simply there.
 * This button exists for the correction case.
 */
export type ResultSheetState = { error: string | null; sheet?: SubjectResultSheet };
export type ComputeResultState = { error: string | null; rows?: number };

export async function readResultSheet(examTermId: string, sectionId: string): Promise<ResultSheetState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_subject_result_sheet', {
    p_exam_term_id: examTermId,
    p_section_id: sectionId,
  });
  if (error || !data) {
    return { error: error ? subjectResultError(error.message) : 'Could not read the results.' };
  }
  return { error: null, sheet: data as unknown as SubjectResultSheet };
}

export async function computeSubjectResults(input: unknown): Promise<ComputeResultState> {
  const parsed = computeSubjectResultSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_compute_subject_result', {
    p_exam_term_id: parsed.data.examTermId,
    p_section_id: parsed.data.sectionId,
  });
  // FR-A16 AC3, same shape as the cash counter's: the refusal aborts the
  // transaction, so the security_event is written by a second call from here.
  if (error && isImpersonationWriteBlocked(error.message)) {
    await recordBlockedWrite(supabase, 'subject_result', 'fn_compute_subject_result');
    return { error: IMPERSONATION_WRITE_BLOCKED_MESSAGE };
  }
  if (error) return { error: subjectResultError(error.message) };

  return { error: null, rows: data ?? 0 };
}

/**
 * FR-J05. The merit list sits on this screen rather than on one of its own
 * because it is the same term's marks read a second way — a total instead of a
 * subject, and a cohort instead of a candidate. The three calls split the way
 * FR-J02's two do: reading, the explicit re-rank, and the one setting the FR
 * insists must be stored rather than implied by an ORDER BY.
 *
 * Ordinary ranking is none of them: signing off the LAST section of the class
 * chains into the positions on its own.
 */
export type PositionSheetState = { error: string | null; sheet?: PositionSheet };
export type ComputePositionsState = { error: string | null; rows?: number };

export async function readPositionSheet(examTermId: string, classLevelId: string): Promise<PositionSheetState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_position_sheet', {
    p_exam_term_id: examTermId,
    p_class_id: classLevelId,
  });
  if (error || !data) {
    return { error: error ? positionError(error.message) : 'Could not read the merit list.' };
  }
  return { error: null, sheet: data as unknown as PositionSheet };
}

export async function computePositions(input: unknown): Promise<ComputePositionsState> {
  const parsed = computePositionsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_compute_positions', {
    p_exam_term_id: parsed.data.examTermId,
    p_class_id: parsed.data.classLevelId,
  });
  if (error) return { error: positionError(error.message) };

  return { error: null, rows: data ?? 0 };
}

export async function setRankPolicy(input: unknown): Promise<{ error: string | null }> {
  const parsed = setRankPolicySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_rank_policy', {
    p_campus_id: parsed.data.campusId,
    p_policy: parsed.data.policy,
  });
  if (error) return { error: positionError(error.message) };

  return { error: null };
}

/**
 * FR-J08. Four calls, and the split is the requirement's:
 *
 *   readWithholdSheet()      who is withheld in this class and why, with the
 *                            money, because AC4 says staff see everything;
 *   syncFeeWithholds()       AC1 and AC2 in one pass — opens what is owed,
 *                            releases what has been paid. A real 10-minute
 *                            cron calls the same RPC; the button exists
 *                            because there is no pg_cron in this stack;
 *   releaseWithhold()        AC3's hardship override, Principal only, reason
 *                            compulsory, actor recorded by the database;
 *   raiseWithhold()          the discipline and document holds, which have no
 *                            sync to open them.
 */
export type WithholdSheetState = { error: string | null; sheet?: WithholdSheet };
export type WithholdSyncState = { error: string | null; result?: WithholdSyncResult };

export async function readWithholdSheet(input: unknown): Promise<WithholdSheetState> {
  const parsed = withholdSheetSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_withhold_sheet', {
    p_exam_term_id: parsed.data.examTermId,
    p_class_id: parsed.data.classLevelId,
  });
  if (error || !data) {
    return { error: error ? withholdError(error.message) : 'Could not read the withhold list.' };
  }
  return { error: null, sheet: data as unknown as WithholdSheet };
}

export async function syncFeeWithholds(input: unknown): Promise<WithholdSyncState> {
  const parsed = syncFeeWithholdsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_sync_fee_withholds', {
    p_exam_term_id: parsed.data.examTermId,
  });
  if (error || !data) {
    return { error: error ? withholdError(error.message) : 'Could not sync the fee withholds.' };
  }
  return { error: null, result: data as unknown as WithholdSyncResult };
}

export async function releaseWithhold(input: unknown): Promise<{ error: string | null }> {
  const parsed = releaseWithholdSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('release_result_withhold', {
    p_withhold_id: parsed.data.withholdId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: withholdError(error.message) };

  return { error: null };
}

export async function raiseWithhold(input: unknown): Promise<{ error: string | null }> {
  const parsed = raiseWithholdSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('raise_result_withhold', {
    p_enrolment_id: parsed.data.enrolmentId,
    p_exam_term_id: parsed.data.examTermId,
    p_reason: parsed.data.reason,
    p_note: parsed.data.note,
  });
  if (error) return { error: withholdError(error.message) };

  return { error: null };
}

export async function setWithholdThreshold(input: unknown): Promise<{ error: string | null }> {
  const parsed = setWithholdThresholdSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_result_withhold_threshold', {
    p_campus_id: parsed.data.campusId,
    p_paisa: parsed.data.rupees * 100,
  });
  if (error) return { error: withholdError(error.message) };

  return { error: null };
}

/**
 * FR-J09. Two calls, and the split is the same one FR-J02 and FR-J05 made:
 *
 *   readReportCardSheet()  who has a card, at which revision, and — for
 *                          anyone who has not — the sentence saying why not;
 *   generateReportCard()   AC3 and AC4. It reserves a revision in one
 *                          transaction, renders and uploads outside it, and
 *                          seals the digest. A withheld candidate is refused
 *                          before the revision is reserved, so no file and no
 *                          number are consumed.
 */
export type ReportCardSheetState = { error: string | null; sheet?: ReportCardSheet };
export type GenerateReportCardState = {
  error: string | null;
  /** 'result_withheld' is AC3's own word, handed over as the DETAIL of the refusal. */
  code?: string;
  downloadUrl?: string;
  revisionNo?: number;
  checksum?: string;
};

export async function readReportCardSheet(input: unknown): Promise<ReportCardSheetState> {
  const parsed = reportCardSheetSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_report_card_sheet', {
    p_exam_term_id: parsed.data.examTermId,
    p_section_id: parsed.data.sectionId,
  });
  if (error || !data) {
    return { error: error ? reportCardError(error.message) : 'Could not read the report cards.' };
  }
  return { error: null, sheet: data as unknown as ReportCardSheet };
}

export async function generateReportCard(input: unknown): Promise<GenerateReportCardState> {
  const parsed = generateReportCardSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('begin_report_card', {
    p_enrolment_id: parsed.data.enrolmentId,
    p_exam_term_id: parsed.data.examTermId,
    p_remark: parsed.data.remark ?? undefined,
  });
  if (error || !data) {
    return {
      error: error ? reportCardError(error.message) : 'Could not produce the report card.',
      code: error?.details ?? undefined,
    };
  }

  const stored = await renderAndStoreReportCard(supabase, data as unknown as ReservedReportCard);
  if (stored.error) return { error: stored.error };

  revalidatePath('/exams/results');
  return { error: null, downloadUrl: stored.downloadUrl, revisionNo: stored.revisionNo, checksum: stored.checksum };
}

/**
 * FR-J12. Four calls, and the split is the resumability model:
 *
 *   startReportCardBatch()    enumerates who is in scope and returns. AC1's
 *                             progress row, before a single page is rendered.
 *   advanceReportCardBatch()  one slice of "claim, render, report", then the
 *                             progress again. The screen calls it until
 *                             nothing is pending, and so could a worker.
 *   readReportCardBatch()     the run as it stands, including AC2's list of
 *                             who was skipped and why.
 *   retryReportCardBatch()    AC4. Only the skipped and failed candidates go
 *                             back in the queue; the merged file is rebuilt in
 *                             full over everyone who succeeded.
 *
 * Nothing here decides anything: the outcome of every candidate is written by
 * the database, and this module only moves bytes between Chromium and the
 * bucket in between.
 */
export type ReportCardBatchState = { error: string | null; batch?: ReportCardBatch };

export async function startReportCardBatch(input: unknown): Promise<ReportCardBatchState> {
  const parsed = startReportCardBatchSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('start_report_card_batch', {
    p_exam_term_id: parsed.data.examTermId,
    p_scope: parsed.data.scope,
    p_target_id: parsed.data.targetId,
    p_remarks: parsed.data.remarks ?? {},
    p_require_remark: parsed.data.requireRemark ?? true,
  });
  if (error || !data) {
    return { error: error ? reportCardError(error.message) : 'Could not start the batch.' };
  }
  return { error: null, batch: data as unknown as ReportCardBatch };
}

export async function advanceReportCardBatch(input: unknown): Promise<ReportCardBatchState> {
  const parsed = reportCardBatchSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const result = await advanceBatch(supabase, parsed.data.batchId);
  if (result.batch && result.batch.pending === 0) revalidatePath('/exams/results');
  return result;
}

export async function readReportCardBatch(input: unknown): Promise<ReportCardBatchState> {
  const parsed = latestReportCardBatchSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_latest_report_card_batch', {
    p_exam_term_id: parsed.data.examTermId,
    p_scope: parsed.data.scope,
    p_target_id: parsed.data.targetId,
  });
  if (error) return { error: reportCardError(error.message) };
  return { error: null, batch: (data as unknown as ReportCardBatch | null) ?? undefined };
}

export async function retryReportCardBatch(input: unknown): Promise<ReportCardBatchState> {
  const parsed = retryReportCardBatchSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('retry_report_card_batch', {
    p_batch_id: parsed.data.batchId,
    p_remarks: parsed.data.remarks ?? {},
  });
  if (error || !data) {
    return { error: error ? reportCardError(error.message) : 'Could not re-run the batch.' };
  }
  return { error: null, batch: data as unknown as ReportCardBatch };
}
