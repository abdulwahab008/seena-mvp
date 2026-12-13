/**
 * Form and input rules for exams: terms, marks, grading, results, report cards, promotion and board registration.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import { todayPk } from '../dates';
import './error-map';
import { BOARDS, rupeesToPaisa } from './common';

// FR-I01: mirrors upsert_exam_term() in
// supabase/migrations/20260731950000_exam_term_definition_and_weightage.sql.
// Weightage is entered as a PERCENTAGE and stored as basis points (1 bp =
// 0.01%), the same smallest-unit discipline as paisa. The two-decimal
// bound is the basis-point floor, re-raised as WEIGHT_PRECISION by
// app.exam_term_weight_bp() — this only keeps an obviously wrong form out
// of a transaction that would raise.
export const EXAM_TERM_WEIGHT_BP_TOTAL = 10000;
export const pctToBasisPoints = (pct: number): number => Math.round(pct * 100);
export const formatWeightPct = (pct: number): string => pct.toFixed(2);

export const upsertExamTermSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  sessionId: z.string().uuid('Choose an academic session'),
  code: z
    .string()
    .trim()
    .min(1, 'Required')
    .max(20, 'At most 20 characters')
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, hyphens and underscores only'),
  name: z.string().trim().min(1, 'Required').max(100),
  nameUr: z.string().trim().max(100).optional(),
  sequence: z.coerce.number().int().min(1, 'From 1').max(40, 'At most 40'),
  weightPct: z.coerce
    .number()
    .min(0, 'Between 0 and 100')
    .max(100, 'Between 0 and 100')
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, {
      message: 'At most two decimal places',
    }),
  countsTowardAnnual: z.boolean(),
});
export type UpsertExamTermInput = z.infer<typeof upsertExamTermSchema>;

export const activateExamTermsSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
});
export type ActivateExamTermsInput = z.infer<typeof activateExamTermsSchema>;

export const examTermIdSchema = z.object({ examTermId: z.string().uuid() });

// FR-I02: mirrors upsert_exam_subject() in
// supabase/migrations/20260731960000_exam_subject_and_component_setup.sql.
// Marks are integers, matching subject.default_max_marks and
// class_subject.max_marks, which are already int — half marks are not
// representable and that is module E's existing decision.
export const MARK_COMPONENT_CODES = ['theory', 'practical', 'internal', 'project', 'viva'] as const;
export type MarkComponentCode = (typeof MARK_COMPONENT_CODES)[number];

// AC4's wording, asserted by pgTAP against fn_exam_entry_readiness(). Kept
// here so a screen rendering the disabled grid without calling the function
// still says the same thing.
export const EXAM_SETUP_PENDING = 'exam setup pending — contact the exam office';

// AC2's wording. The database raises it too — this is the copy a form can
// show before a round trip.
export const PASS_EXCEEDS_MAX = 'pass marks cannot exceed maximum marks';

export const examComponentSchema = z
  .object({
    component: z.enum(MARK_COMPONENT_CODES),
    maxMarks: z.coerce.number().int().min(1, 'Above zero').max(1000),
    passMarks: z.coerce.number().int().min(0, 'Cannot be negative').max(1000),
  })
  .refine((c) => c.passMarks <= c.maxMarks, { message: PASS_EXCEEDS_MAX, path: ['passMarks'] });
export type ExamComponentInput = z.infer<typeof examComponentSchema>;

export const upsertExamSubjectSchema = z
  .object({
    examTermId: z.string().uuid('Choose an exam term'),
    classSubjectId: z.string().uuid('Choose a class subject'),
    components: z.array(examComponentSchema).min(1, 'Add at least one component').max(MARK_COMPONENT_CODES.length),
  })
  .refine((v) => new Set(v.components.map((c) => c.component)).size === v.components.length, {
    message: 'Each component can only be configured once',
    path: ['components'],
  });
export type UpsertExamSubjectInput = z.infer<typeof upsertExamSubjectSchema>;

export const examSubjectTotalMax = (components: { maxMarks: number }[]): number =>
  components.reduce((sum, c) => sum + (Number.isFinite(c.maxMarks) ? c.maxMarks : 0), 0);

export const examSubjectIdSchema = z.object({ examSubjectId: z.string().uuid() });

// FR-I12: teacher mark entry. Mirrors
// supabase/migrations/20260731970000_teacher_mark_entry.sql — the trigger
// trg_mark_range_check is the real gate for every one of these rules; this is
// the copy the grid shows in the cell, before any round trip, which is what
// AC1's "keyboard focus stays in the cell" needs.
export const MARK_STATUSES = ['draft', 'submitted', 'moderated', 'approved', 'locked'] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];

// AC2's wording, and its own default: a campus that never set mark_precision
// awards whole marks.
export const DEFAULT_MARK_PRECISION = 0;
export const WHOLE_NUMBERS_ONLY = 'whole numbers only';
export const MARKS_NEGATIVE = 'marks cannot be negative';
export const MARKS_NOT_A_NUMBER = 'numbers only';

// AC1's wording. The database raises exactly this too.
export const markMaxMessage = (maxMarks: number): string => `max ${maxMarks}`;
export const markPrecisionMessage = (precision: number): string =>
  precision === 0 ? WHOLE_NUMBERS_ONLY : `at most ${precision} decimal place${precision === 1 ? '' : 's'}`;

/**
 * AC1 and AC2 in one place. Returns the message to show in the cell, or null
 * when the value may be saved. An empty cell is valid — it means "no mark
 * yet", which is a delete, not a zero.
 */
export function validateMarkCell(raw: string, maxMarks: number, precision: number): string | null {
  const value = raw.trim();
  if (value === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(value)) return MARKS_NOT_A_NUMBER;

  const n = Number(value);
  if (n < 0) return MARKS_NEGATIVE;
  if (n > maxMarks) return markMaxMessage(maxMarks);
  // By value, not by typing: 45.00 is a whole number, 45.5 is not.
  const scaled = Math.round(n * 10 ** precision) / 10 ** precision;
  if (scaled !== n) return markPrecisionMessage(precision);
  return null;
}

export const markCellSchema = z.object({
  enrolmentId: z.string().uuid(),
  component: z.enum(MARK_COMPONENT_CODES),
  // null clears the cell — fn_upsert_marks deletes the row rather than
  // storing a null, because marks_obtained has no "no mark" value.
  marksObtained: z.number().min(0).max(1000).nullable(),
});

export const upsertMarksSchema = z.object({
  examSubjectId: z.string().uuid(),
  cells: z.array(markCellSchema).min(1),
  // Minted once per queued submission by the offline queue and reused across
  // every retry of that submission, never regenerated — the same discipline
  // as collectCashPaymentSchema's clientIdempotencyKey.
  clientBatchId: z.string().uuid().optional(),
});
export type UpsertMarksInput = z.infer<typeof upsertMarksSchema>;

export const setMarkPrecisionSchema = z.object({
  campusId: z.string().uuid(),
  precision: z.coerce.number().int().min(0).max(2),
});
export type SetMarkPrecisionInput = z.infer<typeof setMarkPrecisionSchema>;

// FR-I11: absent, exempt and debarred handling. Mirrors
// supabase/migrations/20260731980000_exam_absence_exemption_debarment.sql.
export const EXAM_ATTENDANCE_STATUSES = ['present', 'absent', 'exempt', 'debarred'] as const;
export type ExamAttendanceStatus = (typeof EXAM_ATTENDANCE_STATUSES)[number];

export const EXAM_ABSENCE_REASONS = [
  'medical',
  'unauthorised',
  'fee_default',
  'religious_exemption',
  'board_exemption',
  'disciplinary',
] as const;
export type ExamAbsenceReason = (typeof EXAM_ABSENCE_REASONS)[number];

// A UI convenience only: the database accepts any reason with any
// non-present status, deliberately, because a school will eventually have a
// case none of these pairings anticipated. This narrows the dropdown to the
// ones that make sense together so the common case is one click.
export const ABSENCE_REASONS_BY_STATUS: Record<
  Exclude<ExamAttendanceStatus, 'present'>,
  readonly ExamAbsenceReason[]
> = {
  absent: ['medical', 'unauthorised'],
  exempt: ['religious_exemption', 'board_exemption'],
  debarred: ['fee_default', 'disciplinary'],
};

/** AC3's 'AB', and its two siblings. Null for a candidate who sat the paper. */
export const examReportSymbol = (status: ExamAttendanceStatus): string | null =>
  status === 'absent' ? 'AB' : status === 'exempt' ? 'EX' : status === 'debarred' ? 'DEB' : null;

export const setExamAttendanceSchema = z
  .object({
    examSubjectId: z.string().uuid(),
    enrolmentId: z.string().uuid(),
    status: z.enum(EXAM_ATTENDANCE_STATUSES),
    reason: z.enum(EXAM_ABSENCE_REASONS).nullable(),
    note: z.string().max(500).optional(),
  })
  // chk_exam_attendance_reason, both ways: the requirement's mandatory reason
  // code, and no reason at all on a candidate who sat the paper.
  .refine((v) => (v.status === 'present') === (v.reason === null), {
    message: 'Absent, exempt and debarred each need a reason code',
    path: ['reason'],
  });
export type SetExamAttendanceInput = z.infer<typeof setExamAttendanceSchema>;

// FR-I16: mark approval and locking. Mirrors
// supabase/migrations/20260731990000_mark_approval_and_locking.sql.
//
// AC3's own token, raised by trg_mark_entry_block_when_locked for every
// caller. Kept here so a grid that already knows the set is locked says the
// same thing as the refusal it would get.
export const MARKS_LOCKED = 'marks_locked';

/** The roles fn_approve_marks() accepts — FR-I01's lock_exam_term() gate. */
export const MARK_APPROVER_ROLES = ['super_admin', 'owner', 'principal', 'exam_controller'] as const;

export const approveMarksSchema = z.object({
  examSubjectId: z.string().uuid(),
  sectionId: z.string().uuid(),
});
export type ApproveMarksInput = z.infer<typeof approveMarksSchema>;

// FR-I17: break-glass mark unlock. Mirrors
// supabase/migrations/20260731991000_break_glass_mark_unlock.sql.
//
// Two role lists, and the gap between them IS the control: the person who
// wants the marks open is never the person who opens them. A user in both
// lists still cannot approve their OWN request — chk_unlock_no_self_approve is
// a table constraint, so that holds for every caller, not just this form.
export const MARK_UNLOCK_REQUESTER_ROLES = [
  'super_admin',
  'owner',
  'principal',
  'vice_principal',
  'exam_controller',
] as const;
export const MARK_UNLOCK_APPROVER_ROLES = ['super_admin', 'owner', 'principal'] as const;

export const UNLOCK_REASON_MIN = 10;
export const DEFAULT_UNLOCK_WINDOW_MINUTES = 60;
export const MIN_UNLOCK_WINDOW_MINUTES = 1;
export const MAX_UNLOCK_WINDOW_MINUTES = 240;

export const requestMarkUnlockSchema = z.object({
  examSubjectId: z.string().uuid(),
  sectionId: z.string().uuid(),
  reason: z
    .string()
    .trim()
    .min(UNLOCK_REASON_MIN, `Say why in at least ${UNLOCK_REASON_MIN} characters`)
    .max(2000),
});
export type RequestMarkUnlockInput = z.infer<typeof requestMarkUnlockSchema>;

export const breakGlassUnlockSchema = z.object({
  requestId: z.string().uuid(),
  windowMinutes: z.coerce
    .number()
    .int()
    .min(MIN_UNLOCK_WINDOW_MINUTES)
    .max(MAX_UNLOCK_WINDOW_MINUTES)
    .default(DEFAULT_UNLOCK_WINDOW_MINUTES),
});
export type BreakGlassUnlockInput = z.infer<typeof breakGlassUnlockSchema>;

export const rejectMarkUnlockSchema = z.object({
  requestId: z.string().uuid(),
  note: z.string().trim().max(2000).optional(),
});
export type RejectMarkUnlockInput = z.infer<typeof rejectMarkUnlockSchema>;

/** Minutes left in an open window, floored at 0. Null when there is no window. */
export function unlockMinutesLeft(expiresAt: string | null | undefined, now: number = Date.now()): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 60_000));
}

// FR-I14: mandatory teacher override of OCR marks. Mirrors
// supabase/migrations/20260731992000_mandatory_ocr_mark_override.sql.
//
// The three values mark_entry.source can hold. There is deliberately no
// "suggested" or "pending" value: an unreviewed machine mark is not a
// mark_entry row at all, it is an ocr_mark_suggestion, and only
// fn_promote_ocr_marks() can move it across.
export const MARK_SOURCES = ['manual', 'ocr_confirmed', 'ocr_overridden'] as const;
export type MarkSource = (typeof MARK_SOURCES)[number];

/** What the cell badge says. Null for a mark somebody typed. */
export const markSourceLabel = (source: MarkSource | undefined): string | null =>
  source === 'ocr_confirmed' ? 'OCR confirmed' : source === 'ocr_overridden' ? 'OCR amended' : null;

export const OCR_CANCEL_REASON_MIN = 10;

/**
 * AC1's sentence, built here so the button can say what the refusal would say
 * before anyone presses it. fn_promote_ocr_marks() raises exactly this.
 */
export const ocrReviewProgressMessage = (reviewed: number, total: number): string =>
  `${reviewed} of ${total} scripts reviewed`;

export const ocrReviewEntrySchema = z.object({
  enrolmentId: z.string().uuid(),
  questionNo: z.number().int().min(1),
  // Omitted means "accept what the machine said". The value the machine
  // actually read is never sent from the client — fn_record_ocr_review() copies
  // it from the suggestion, so "the teacher changed it" stays falsifiable.
  finalValue: z.number().min(0).max(1000).optional(),
});

export const recordOcrReviewSchema = z.object({
  jobId: z.string().uuid(),
  // AC3: a bulk accept of a page sends one entry per script, and one review row
  // lands per entry. There is no payload shape that means "a page".
  reviews: z.array(ocrReviewEntrySchema).min(1),
});
export type RecordOcrReviewInput = z.infer<typeof recordOcrReviewSchema>;

export const promoteOcrMarksSchema = z.object({ jobId: z.string().uuid() });
export type PromoteOcrMarksInput = z.infer<typeof promoteOcrMarksSchema>;

export const cancelOcrJobSchema = z.object({
  jobId: z.string().uuid(),
  reason: z
    .string()
    .trim()
    .min(OCR_CANCEL_REASON_MIN, `Say why in at least ${OCR_CANCEL_REASON_MIN} characters`)
    .max(2000),
});
export type CancelOcrJobInput = z.infer<typeof cancelOcrJobSchema>;

// FR-J01: board grading scheme configuration. Mirrors
// supabase/migrations/20260731995000_board_grading_scheme.sql.
//
// Percentages and band bounds live on a two-decimal grid. That is not a
// display choice: FR-J02 rounds a percentage to two decimals once and grades
// THAT number, so a boundary is only unambiguous if the boundary is on the
// same grid. 32.995% is 33.00% and grades as such.
export type Board = (typeof BOARDS)[number];

export const GRADING_SCHEME_STATUSES = ['draft', 'active', 'retired'] as const;
export type GradingSchemeStatus = (typeof GRADING_SCHEME_STATUSES)[number];

/** save_grading_scheme(), activate_grading_scheme(), new_grading_scheme_version(). */
export const GRADING_SCHEME_ROLES = ['super_admin', 'owner', 'principal', 'exam_controller'] as const;

/** One step on the two-decimal grid — the distance between adjacent bands. */
export const PCT_STEP = 0.01;

/**
 * Round half away from zero at two decimals, matching Postgres
 * round(numeric, 2).
 *
 * The shift is done on the DECIMAL representation rather than by multiplying,
 * because a double cannot hold 32.995: `32.995 * 100` is 3299.4999999999995 and
 * Math.round would give 32.99 where Postgres numeric gives 33.00. Parsing
 * "32.995e2" instead asks the number parser for the nearest double to 3299.5,
 * which is exact — the same answer the database reaches, on the value the user
 * actually typed.
 *
 * This is a preview. The percentage a result is graded on is computed in
 * numeric, in the database, and never here.
 */
export function roundPct(pct: number): number {
  if (!Number.isFinite(pct)) return pct;
  const literal = `${pct}`;
  if (literal.includes('e') || literal.includes('E')) return Math.round(pct * 100) / 100;
  const shifted = Number(`${literal}e2`);
  return Number(`${Math.sign(shifted) * Math.round(Math.abs(shifted))}e-2`);
}

const pct2 = (n: number) => n.toFixed(2);

export const gradingBandSchema = z
  .object({
    gradeLabel: z.string().trim().min(1, 'A band needs a grade').max(8),
    minPct: z.coerce.number().min(0, 'Not below 0').max(100, 'Not above 100'),
    maxPct: z.coerce.number().min(0, 'Not below 0').max(100, 'Not above 100'),
    gpaPoint: z.coerce.number().min(0).max(9.99).nullable().optional(),
    isPass: z.boolean().default(true),
    remarkEn: z.string().trim().max(160).optional(),
    remarkUr: z.string().trim().max(160).optional(),
  })
  .refine((b) => b.minPct <= b.maxPct, { message: 'The lower bound cannot exceed the upper', path: ['maxPct'] });
export type GradingBandInput = z.infer<typeof gradingBandSchema>;

export const saveGradingSchemeSchema = z.object({
  schemeId: z.string().uuid().optional(),
  board: z.enum(BOARDS),
  name: z.string().trim().min(1, 'A scheme needs a name').max(120),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date this scale starts applying'),
  bands: z.array(gradingBandSchema).min(1, 'A grading scheme needs at least one band'),
});
export type SaveGradingSchemeInput = z.infer<typeof saveGradingSchemeSchema>;

export const gradingSchemeIdSchema = z.object({ schemeId: z.string().uuid() });

export const newGradingSchemeVersionSchema = z.object({
  schemeId: z.string().uuid(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date the new version starts applying'),
});
export type NewGradingSchemeVersionInput = z.infer<typeof newGradingSchemeVersionSchema>;

/**
 * The same gap/overlap rule app.fn_grading_band_coverage_error() holds, so the
 * editor can name the uncovered range while the controller is still typing.
 * The database is still the gate — save_grading_scheme() re-runs it before
 * writing a row — but a boundary is much easier to fix while you can see it.
 *
 * Returns null when the bands cover 0.00-100.00 exactly once, else the same
 * sentence the database would refuse with.
 */
export function gradingBandCoverageError(bands: { gradeLabel: string; minPct: number; maxPct: number }[]): string | null {
  if (bands.length === 0) return 'a grading scheme needs at least one band';

  const bad = bands.find((b) => b.minPct > b.maxPct || b.minPct < 0 || b.maxPct > 100);
  if (bad) {
    return `band ${bad.gradeLabel} has bounds ${pct2(bad.minPct)}-${pct2(bad.maxPct)}, which is not a range inside 0.00-100.00`;
  }
  const imprecise = bands.find((b) => roundPct(b.minPct) !== b.minPct || roundPct(b.maxPct) !== b.maxPct);
  if (imprecise) return `band ${imprecise.gradeLabel} bounds must have at most two decimal places`;

  const sorted = [...bands].sort((a, b) => a.minPct - b.minPct);
  if (sorted[0]!.minPct > 0) return `grading bands leave 0.00-${pct2(sorted[0]!.minPct)} uncovered`;

  const ceiling = Math.max(...bands.map((b) => b.maxPct));
  if (ceiling < 100) return `grading bands leave ${pct2(ceiling)}-100.00 uncovered`;

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const band = sorted[i]!;
    const expected = roundPct(prev.maxPct + PCT_STEP);
    if (band.minPct === expected) continue;
    if (band.minPct > expected) {
      return `grading bands leave ${pct2(prev.maxPct)}-${pct2(band.minPct)} uncovered`;
    }
    return `grading bands ${prev.gradeLabel} and ${band.gradeLabel} overlap between ${pct2(band.minPct)} and ${pct2(prev.maxPct)}`;
  }
  return null;
}

/** The band a percentage falls in, on the same two-decimal grid the database uses. */
export function bandForPct<T extends { minPct: number; maxPct: number }>(bands: T[], pct: number | null): T | null {
  if (pct === null || Number.isNaN(pct)) return null;
  const p = roundPct(pct);
  return bands.find((b) => p >= b.minPct && p <= b.maxPct) ?? null;
}

/**
 * The published FBISE scale, as the configuration screen's preset. It is here
 * and not seeded into the database on purpose: a board's bands are a fact
 * about a particular gazette in a particular year, and a scale nobody chose
 * quietly grading transcripts is exactly what FR-J01's Notes warn about. A
 * human clicks this, reads it, and saves it.
 */
export const FBISE_PRESET_BANDS: GradingBandInput[] = [
  { gradeLabel: 'A1', minPct: 80, maxPct: 100, gpaPoint: 4.0, isPass: true, remarkEn: 'Outstanding' },
  { gradeLabel: 'A', minPct: 70, maxPct: 79.99, gpaPoint: 3.7, isPass: true, remarkEn: 'Excellent' },
  { gradeLabel: 'B', minPct: 60, maxPct: 69.99, gpaPoint: 3.3, isPass: true, remarkEn: 'Very good' },
  { gradeLabel: 'C', minPct: 50, maxPct: 59.99, gpaPoint: 3.0, isPass: true, remarkEn: 'Good' },
  { gradeLabel: 'D', minPct: 40, maxPct: 49.99, gpaPoint: 2.5, isPass: true, remarkEn: 'Fair' },
  { gradeLabel: 'E', minPct: 33, maxPct: 39.99, gpaPoint: 2.0, isPass: true, remarkEn: 'Satisfactory' },
  { gradeLabel: 'F', minPct: 0, maxPct: 32.99, gpaPoint: 0, isPass: false, remarkEn: 'Fail' },
];

// FR-J02: subject term result computation. Mirrors
// supabase/migrations/20260731996000_subject_term_result_computation.sql.
//
// The Actors are System and Exam Controller; a Vice Principal is in the list
// because fn_compute_subject_result() accepts one and a screen that hid the
// button from a role the database allows would be lying about the rule.
export const RESULT_COMPUTE_ROLES = [
  'super_admin',
  'owner',
  'principal',
  'vice_principal',
  'exam_controller',
] as const;

export const computeSubjectResultSchema = z.object({
  examTermId: z.string().uuid(),
  sectionId: z.string().uuid(),
});
export type ComputeSubjectResultInput = z.infer<typeof computeSubjectResultSchema>;

// FR-J03: weighted aggregation across terms. Mirrors
// supabase/migrations/20260731997000_weighted_annual_aggregation.sql.
//
// The recompute is per CLASS, not per section: an annual result spans every
// section of the class, because FR-I02's exam_subject is per class and only
// the class has one answer for what a subject was worth this year.
export const computeAnnualResultSchema = z.object({
  sessionId: z.string().uuid(),
  classLevelId: z.string().uuid(),
});
export type ComputeAnnualResultInput = z.infer<typeof computeAnnualResultSchema>;

// FR-J05: class and section position. Mirrors
// supabase/migrations/20260731998000_class_and_section_position.sql.
//
// Ranking is per CLASS for the reason the annual aggregate is: a class
// position is against every section of the class, and one taken while a
// section is still marking would move the day that section landed.
export const RANK_POLICIES = ['exclude_absentees', 'include_all'] as const;

export const computePositionsSchema = z.object({
  examTermId: z.string().uuid(),
  classLevelId: z.string().uuid(),
});
export type ComputePositionsInput = z.infer<typeof computePositionsSchema>;

export const setRankPolicySchema = z.object({
  campusId: z.string().uuid(),
  policy: z.enum(RANK_POLICIES),
});
export type SetRankPolicyInput = z.infer<typeof setRankPolicySchema>;

// FR-J08. A withhold is per (candidate, term); the screen that manages them
// is per class, because that is the list the accounts office works through.
export const WITHHOLD_MANUAL_REASONS = ['discipline', 'document_pending'] as const;

export const withholdSheetSchema = z.object({
  examTermId: z.string().uuid(),
  classLevelId: z.string().uuid(),
});
export type WithholdSheetInput = z.infer<typeof withholdSheetSchema>;

export const syncFeeWithholdsSchema = z.object({
  examTermId: z.string().uuid(),
});
export type SyncFeeWithholdsInput = z.infer<typeof syncFeeWithholdsSchema>;

// The reason is compulsory here as well as in the database: an override with
// no explanation is the one thing AC3 is asking to be recorded.
export const releaseWithholdSchema = z.object({
  withholdId: z.string().uuid(),
  reason: z.string().trim().min(10, 'Say why the dues are being set aside — at least a sentence.').max(500),
});
export type ReleaseWithholdInput = z.infer<typeof releaseWithholdSchema>;

export const raiseWithholdSchema = z.object({
  enrolmentId: z.string().uuid(),
  examTermId: z.string().uuid(),
  reason: z.enum(WITHHOLD_MANUAL_REASONS),
  note: z.string().trim().min(5, 'Say why this result is being held.').max(500),
});
export type RaiseWithholdInput = z.infer<typeof raiseWithholdSchema>;

// Rupees on the screen, paisa in the database — the conversion happens once,
// in the action, so no component has to remember which unit it is holding.
export const setWithholdThresholdSchema = z.object({
  campusId: z.string().uuid(),
  rupees: z.coerce.number({ message: 'Enter an amount in rupees' }).int('Whole rupees only').min(0, 'The threshold cannot be negative').max(100_000_000, 'That threshold is too large'),
});
export type SetWithholdThresholdInput = z.infer<typeof setWithholdThresholdSchema>;

// FR-J09. A report card is per (candidate, term); the screen that prints them
// is per section, because that is the pile a class teacher hands out.
export const reportCardSheetSchema = z.object({
  examTermId: z.string().uuid(),
  sectionId: z.string().uuid(),
});
export type ReportCardSheetInput = z.infer<typeof reportCardSheetSchema>;

// The remark is optional: a regeneration after a marks correction carries the
// previous revision's words forward rather than silently dropping them.
export const generateReportCardSchema = z.object({
  enrolmentId: z.string().uuid(),
  examTermId: z.string().uuid(),
  remark: z.string().trim().max(500).optional(),
});
export type GenerateReportCardInput = z.infer<typeof generateReportCardSchema>;

// FR-J12. The remarks travel WITH the batch rather than being typed into each
// card afterwards: AC2 counts a candidate with no remark among the skipped, so
// the map the screen has already collected is what decides which six they are.
export const REPORT_CARD_BATCH_SCOPES = ['section', 'class', 'campus'] as const;

const batchRemarks = z.record(z.string().uuid(), z.string().trim().max(500)).optional();

export const startReportCardBatchSchema = z.object({
  examTermId: z.string().uuid(),
  scope: z.enum(REPORT_CARD_BATCH_SCOPES),
  targetId: z.string().uuid(),
  remarks: batchRemarks,
  requireRemark: z.boolean().optional(),
});
export type StartReportCardBatchInput = z.infer<typeof startReportCardBatchSchema>;

export const reportCardBatchSchema = z.object({ batchId: z.string().uuid() });
export type ReportCardBatchInput = z.infer<typeof reportCardBatchSchema>;

export const retryReportCardBatchSchema = z.object({
  batchId: z.string().uuid(),
  remarks: batchRemarks,
});
export type RetryReportCardBatchInput = z.infer<typeof retryReportCardBatchSchema>;

export const latestReportCardBatchSchema = z.object({
  examTermId: z.string().uuid(),
  scope: z.enum(REPORT_CARD_BATCH_SCOPES),
  targetId: z.string().uuid(),
});
export type LatestReportCardBatchInput = z.infer<typeof latestReportCardBatchSchema>;

// FR-H09: syllabus scope for a generated exam paper.
export const paperScopeRequestSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title for the paper').max(200),
  unitIds: z.array(z.string().uuid()).min(1, 'Select at least one chapter').max(100),
  sectionId: z.string().uuid().optional().or(z.literal('')),
  untaughtOverride: z.boolean().optional(),
});
export type PaperRequestInput = z.input<typeof paperScopeRequestSchema>;

// FR-J10: class teacher remarks (250 characters, English or Urdu).
export const REMARK_MAX_LENGTH = 250;
export const remarkSchema = z.object({
  enrolmentId: z.string().uuid(),
  examTermId: z.string().uuid(),
  text: z.string().trim().min(1, 'Write a remark').max(REMARK_MAX_LENGTH, `At most ${REMARK_MAX_LENGTH} characters`),
  libraryId: z.string().uuid().optional().or(z.literal('')),
});
export type RemarkInput = z.input<typeof remarkSchema>;
export const applyRemarkSchema = z.object({
  examTermId: z.string().uuid(),
  enrolmentIds: z.array(z.string().uuid()).min(1, 'Select at least one student').max(300),
  text: z.string().trim().min(1, 'Write a remark').max(REMARK_MAX_LENGTH, `At most ${REMARK_MAX_LENGTH} characters`),
  libraryId: z.string().uuid().optional().or(z.literal('')),
});
export type ApplyRemarkInput = z.input<typeof applyRemarkSchema>;
export const libraryEntrySchema = z.object({
  category: z.enum(['praise', 'improvement', 'behaviour', 'attendance', 'general']),
  textEn: z.string().trim().min(1, 'Write the English text').max(REMARK_MAX_LENGTH),
  textUr: z.string().trim().max(REMARK_MAX_LENGTH).optional(),
});
export type LibraryEntryInput = z.input<typeof libraryEntrySchema>;
// FR-I03: datesheet, exam halls and slots.
const TIME_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const createDatesheetSchema = z.object({
  campusId: z.string().uuid(),
  examTermId: z.string().uuid(),
  title: z.string().trim().min(1, 'Enter a title').max(120),
});
export type CreateDatesheetInput = z.infer<typeof createDatesheetSchema>;
export const examHallSchema = z.object({
  campusId: z.string().uuid(),
  code: z.string().trim().min(1, 'Enter a hall code').max(20),
  name: z.string().trim().min(1, 'Enter a hall name').max(80),
  rowsCount: z.number({ message: 'Enter the rows' }).int('Whole rows only').min(1, 'At least 1 row').max(100),
  seatsPerRow: z.number({ message: 'Enter the seats per row' }).int('Whole seats only').min(1, 'At least 1 seat').max(100),
});
export type ExamHallInput = z.infer<typeof examHallSchema>;
export const datesheetSlotSchema = z
  .object({
    datesheetId: z.string().uuid(),
    examSubjectId: z.string().uuid({ message: 'Choose a paper' }),
    examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
    startTime: z.string().regex(TIME_HHMM, 'Enter a start time'),
    endTime: z.string().regex(TIME_HHMM, 'Enter an end time'),
    hallId: z.string().uuid().optional().or(z.literal('')),
    invigilators: z.number({ message: 'Enter the invigilators' }).int('Whole numbers only').min(1, 'At least 1').max(50),
  })
  .refine((v) => v.endTime > v.startTime, { message: 'The paper must end after it starts', path: ['endTime'] });
export type DatesheetSlotInput = z.input<typeof datesheetSlotSchema>;
export const examSettingsSchema = z.object({
  campusId: z.string().uuid(),
  jummahCutoff: z.string().regex(TIME_HHMM, 'Enter a time').optional(),
  questionCooldownTerms: z.number().int().min(0).max(40).optional(),
  cooldownMode: z.enum(['warn', 'block']).optional(),
  maxModerationDelta: z.number().min(0).max(100).optional(),
  maxModerationPct: z.number().min(0).max(100).nullable().optional(),
  paperReleaseOffsetMinutes: z.number().int().min(0).max(1440).optional(),
  invigilationMaxDuties: z.number().int().min(1).max(100).optional(),
});
export type ExamSettingsInput = z.infer<typeof examSettingsSchema>;

// FR-I10: invigilation roster.
export const invigilationExclusionSchema = z.object({
  examTermId: z.string().uuid(),
  staffUserId: z.string().uuid({ message: 'Choose a staff member' }),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date').refine((v) => v >= todayPk(), 'The date cannot be in the past'),
  reason: z.string().trim().min(1, 'Enter a reason').max(300, 'Keep the reason under 300 characters'),
});
export type InvigilationExclusionInput = z.infer<typeof invigilationExclusionSchema>;
export const invigilationDutySchema = z.object({
  slotId: z.string().uuid(),
  staffUserId: z.string().uuid({ message: 'Choose a staff member' }),
});
export type InvigilationDutyInput = z.infer<typeof invigilationDutySchema>;

// FR-I05: board patterns and paper generation requests.
export const BOARD_CODES = ['FBISE', 'PUNJAB', 'SINDH', 'KPK', 'BALOCHISTAN', 'AKU_EB', 'CAMBRIDGE'] as const;
const sectionCount = z.number({ message: 'Enter a number' }).int('Whole numbers only').min(0).max(200);
const sectionMarks = z.number({ message: 'Enter a number' }).int('Whole marks only').min(0).max(100);
export const boardPatternSchema = z
  .object({
    code: z.string().trim().min(1, 'Enter a pattern code').max(40),
    name: z.string().trim().min(1, 'Enter a pattern name').max(120),
    board: z.enum(BOARD_CODES, { message: 'Choose a board' }),
    mcqCount: sectionCount,
    mcqMarks: sectionMarks,
    shortCount: sectionCount,
    shortMarks: sectionMarks,
    longCount: sectionCount,
    longMarks: sectionMarks,
  })
  .refine((v) => v.mcqCount * v.mcqMarks + v.shortCount * v.shortMarks + v.longCount * v.longMarks > 0, { message: 'The pattern needs at least one question', path: ['mcqCount'] });
export type BoardPatternInput = z.infer<typeof boardPatternSchema>;
export const paperRequestSchema = z.object({
  examSubjectId: z.string().uuid({ message: 'Choose a paper' }),
  boardPatternId: z.string().uuid({ message: 'Choose a pattern' }),
  chaptersText: z.string().trim().min(1, 'Enter at least one chapter'),
  totalMarks: z.number({ message: 'Enter the total marks' }).int('Whole marks only').min(1).max(1000),
  setCount: z.number({ message: 'Enter the number of sets' }).int().min(1).max(4),
});
export type PaperRequestFormInput = z.infer<typeof paperRequestSchema>;
// FR-I06: replacing a flagged question and publishing a paper.
export const replaceQuestionSchema = z.object({
  itemId: z.string().uuid(),
  text: z.string().trim().min(1, 'Enter the replacement question').max(2000, 'At most 2000 characters'),
});
export type ReplaceQuestionInput = z.infer<typeof replaceQuestionSchema>;
// Teachers typing questions into the bank.
export const bankQuestionSchema = z
  .object({
    classSubjectId: z.string().uuid('Choose a class and subject'),
    chapter: z.string().trim().min(1, 'Enter the chapter').max(80, 'At most 80 characters'),
    type: z.enum(['mcq', 'short', 'long']),
    marks: z.number({ invalid_type_error: 'Enter the marks' }).int().min(1, 'At least 1 mark').max(100),
    text: z.string().trim().min(1, 'Enter the question').max(2000, 'At most 2000 characters'),
    optionA: z.string().trim().max(500),
    optionB: z.string().trim().max(500),
    optionC: z.string().trim().max(500),
    optionD: z.string().trim().max(500),
    answer: z.string().trim().max(2000, 'At most 2000 characters'),
    difficulty: z.enum(['easy', 'medium', 'hard']),
  })
  .superRefine((v, ctx) => {
    if (v.type !== 'mcq') return;
    if (![v.optionA, v.optionB, v.optionC, v.optionD].every(Boolean)) ctx.addIssue({ code: 'custom', path: ['optionA'], message: 'An MCQ needs all four options' });
    if (!['A', 'B', 'C', 'D'].includes(v.answer)) ctx.addIssue({ code: 'custom', path: ['answer'], message: 'Choose the correct option' });
  });
export type BankQuestionInput = z.infer<typeof bankQuestionSchema>;
export const publishPaperSchema = z.object({
  paperId: z.string().uuid(),
  overrideReason: z.string().trim().max(500, 'At most 500 characters').optional(),
});
export type PublishPaperInput = z.infer<typeof publishPaperSchema>;
export const cooldownSettingsSchema = z.object({
  campusId: z.string().uuid(),
  questionCooldownTerms: z.number({ message: 'Enter the number of terms' }).int('Whole terms only').min(0).max(40),
  cooldownMode: z.enum(['warn', 'block']),
});
export type CooldownSettingsInput = z.infer<typeof cooldownSettingsSchema>;
// FR-I15: moderation of a section's marks.
export const moderationSchema = z.object({
  examSubjectId: z.string().uuid(),
  sectionId: z.string().uuid(),
  delta: z
    .number({ message: 'Enter the adjustment in marks' })
    .refine((n) => n !== 0, 'The adjustment cannot be zero')
    .refine((n) => Math.abs(n) <= 100, 'Enter a smaller adjustment'),
  reason: z.string().trim().min(20, 'Give a reason of at least 20 characters').max(500, 'At most 500 characters'),
});
export type ModerationInput = z.infer<typeof moderationSchema>;
export const reverseModerationSchema = z.object({
  moderationId: z.string().uuid(),
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(500, 'At most 500 characters'),
});
export type ReverseModerationInput = z.infer<typeof reverseModerationSchema>;

// FR-I07: build Set A / Set B from the question bank.
export const buildSetsSchema = z.object({
  examSubjectId: z.string().uuid({ message: 'Choose a paper' }),
  boardPatternId: z.string().uuid({ message: 'Choose a pattern' }),
  chaptersText: z.string().trim().min(1, 'Enter at least one chapter'),
  setCount: z.number({ message: 'Enter the number of sets' }).int('Whole sets only').min(1).max(4),
  maxIdentical: z.number({ message: 'Enter a number' }).int('Whole questions only').min(0).max(10),
  replace: z.boolean().default(false),
});
export type BuildSetsInput = z.input<typeof buildSetsSchema>;
/** "Ch.1, Ch.2; Ch.3" -> ["Ch.1", "Ch.2", "Ch.3"] */
export function parseChapters(text: string): string[] {
  return [...new Set(text.split(/[,;\n]/).map((c) => c.trim()).filter(Boolean))];
}
// FR-J04: promotion and compartment decision. Mirrors
// supabase/migrations/20260802400100_promotion_decision.sql.
export const PROMOTION_DECISIONS = ['promoted', 'promoted_on_trial', 'compartment', 'detained', 'pending'] as const;
export type PromotionDecision = (typeof PROMOTION_DECISIONS)[number];
export const evaluatePromotionSchema = z.object({
  sessionId: z.string().uuid(),
  classId: z.string().uuid(),
});
export type EvaluatePromotionInput = z.infer<typeof evaluatePromotionSchema>;
export const promotionRuleSchema = z
  .object({
    campusId: z.string().uuid(),
    classId: z.string().uuid().nullable(),
    minAggregatePct: z.number({ message: 'Enter the minimum aggregate' }).min(0, 'At least 0').max(100, 'At most 100'),
    maxFailedForCompartment: z.number({ message: 'Enter a number' }).int('Whole subjects only').min(0).max(30),
    maxFailedForPromotion: z.number({ message: 'Enter a number' }).int('Whole subjects only').min(0).max(30),
  })
  .refine((v) => v.maxFailedForPromotion <= v.maxFailedForCompartment, {
    message: 'Failures allowed for promotion cannot exceed those allowed for a compartment',
    path: ['maxFailedForPromotion'],
  });
export type PromotionRuleInput = z.infer<typeof promotionRuleSchema>;
export const overridePromotionSchema = z.object({
  decisionId: z.string().uuid(),
  decision: z.enum(['promoted', 'promoted_on_trial', 'compartment', 'detained']),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
});
export type OverridePromotionInput = z.infer<typeof overridePromotionSchema>;

// FR-J11: report card + next-cycle challan packet. Mirrors
// supabase/migrations/20260802400300_report_card_packet.sql.
const billingPeriodField = z
  .string()
  .regex(/^\d{4}-\d{2}(-\d{2})?$/, 'Choose a month')
  .optional()
  .or(z.literal(''));
export const packetPlanSchema = z.object({
  examTermId: z.string().uuid(),
  sectionId: z.string().uuid(),
  billingPeriod: billingPeriodField,
});
export type PacketPlanInput = z.infer<typeof packetPlanSchema>;
export const assemblePacketSchema = z.object({
  enrolmentId: z.string().uuid(),
  examTermId: z.string().uuid(),
  billingPeriod: billingPeriodField,
});
export type AssemblePacketInput = z.infer<typeof assemblePacketSchema>;

// FR-J14: re-sit and improvement substitution. Mirrors
// supabase/migrations/20260802400500_resit_improvement_substitution.sql.
export const RESIT_POLICIES = ['latest', 'best_of', 'capped_at_pass'] as const;
export type ResitPolicy = (typeof RESIT_POLICIES)[number];
export const ATTEMPT_TYPES = ['resit', 'improvement'] as const;
export const setResitPolicySchema = z.object({
  campusId: z.string().uuid(),
  policy: z.enum(RESIT_POLICIES, { message: 'Choose a policy' }),
});
export type SetResitPolicyInput = z.infer<typeof setResitPolicySchema>;
export const generateResitListSchema = z.object({ examTermId: z.string().uuid() });
export const recordAttemptSchema = z.object({
  enrolmentId: z.string().uuid(),
  examSubjectId: z.string().uuid(),
  attemptType: z.enum(ATTEMPT_TYPES, { message: 'Choose re-sit or improvement' }),
  obtained: z.number({ message: 'Enter the marks' }).min(0, 'Marks cannot be negative').max(1000),
  satOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date it was sat'),
});
export type RecordAttemptInput = z.infer<typeof recordAttemptSchema>;
export const grantResitExceptionSchema = z.object({
  enrolmentId: z.string().uuid(),
  examSubjectId: z.string().uuid(),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
});
export type GrantResitExceptionInput = z.infer<typeof grantResitExceptionSchema>;

// FR-J07: topic mastery capture. Mirrors
// supabase/migrations/20260802400600_topic_mastery.sql.
export const examQuestionSchema = z.object({
  question_no: z.number().int().min(1),
  max_marks: z.number({ message: 'Enter the marks' }).positive('Marks must be above zero').max(1000),
  chapter_no: z.number().int().min(1).nullable(),
  chapter_title: z.string().trim().max(100),
});
export const saveExamQuestionsSchema = z.object({
  examSubjectId: z.string().uuid(),
  questions: z.array(examQuestionSchema).min(1, 'Add at least one question').max(200),
});
export type SaveExamQuestionsInput = z.infer<typeof saveExamQuestionsSchema>;
export const saveQuestionMarksSchema = z.object({
  examSubjectId: z.string().uuid(),
  rows: z
    .array(
      z.object({
        enrolment_id: z.string().uuid(),
        marks: z.array(z.object({ question_no: z.number().int().min(1), obtained: z.number().min(0) })).min(1),
      }),
    )
    .min(1, 'Enter at least one mark'),
});
export type SaveQuestionMarksInput = z.infer<typeof saveQuestionMarksSchema>;
export const masterySheetSchema = z.object({ enrolmentId: z.string().uuid() });

// FR-T12: board examination form export and fee reconciliation. Mirrors
// supabase/migrations/20260802400700_board_exam_form_export.sql. Money is paisa;
// the form takes rupees and converts once, here.
export const CANDIDATE_CATEGORIES = ['regular', 'improvement', 'private'] as const;
export const REGISTRATION_ELECTIONS = ['compulsory', 'elective', 'improvement'] as const;
export const boardFeeScheduleSchema = z
  .object({
    boardCode: z.enum(BOARD_CODES, { message: 'Choose a board' }),
    sessionYear: z.number({ message: 'Enter the session year' }).int().min(2000).max(2100),
    candidateCategory: z.enum(CANDIDATE_CATEGORIES, { message: 'Choose a category' }),
    perCandidateRupees: z.number({ message: 'Enter the per-candidate fee' }).min(0, 'Cannot be negative').max(10_000_000),
    perPaperRupees: z.number({ message: 'Enter the per-paper fee' }).min(0, 'Cannot be negative').max(10_000_000),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the effective date'),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.perCandidateRupees > 0 || v.perPaperRupees > 0, { message: 'A schedule must charge something', path: ['perCandidateRupees'] })
  .transform((v) => ({ ...v, perCandidatePaisa: rupeesToPaisa(v.perCandidateRupees), perPaperPaisa: rupeesToPaisa(v.perPaperRupees) }));
export type BoardFeeScheduleInput = z.input<typeof boardFeeScheduleSchema>;
export const examRegistrationSchema = z.object({
  studentId: z.string().uuid('Choose a student'),
  sessionId: z.string().uuid(),
  boardCode: z.enum(BOARD_CODES, { message: 'Choose a board' }),
  sessionYear: z.number({ message: 'Enter the session year' }).int().min(2000).max(2100),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the exam session date'),
  candidateCategory: z.enum(CANDIDATE_CATEGORIES, { message: 'Choose a category' }),
  groupCode: z.string().trim().max(30).optional(),
  rollNo: z.string().trim().max(30).optional(),
  subjects: z
    .array(
      z.object({
        subjectCode: z.string().trim().min(1, 'Enter the subject code').max(20),
        election: z.enum(REGISTRATION_ELECTIONS),
      }),
    )
    .min(1, 'Add at least one subject'),
}).refine((v) => Math.abs(Number(v.sessionDate.slice(0, 4)) - v.sessionYear) <= 1, { message: 'The session date should fall in the session year', path: ['sessionDate'] });
export type ExamRegistrationInput = z.infer<typeof examRegistrationSchema>;
export const boardExamExportSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  boardCode: z.enum(BOARD_CODES, { message: 'Choose a board' }),
  sessionYear: z.number({ message: 'Enter the session year' }).int().min(2000).max(2100),
});
export type BoardExamExportInput = z.infer<typeof boardExamExportSchema>;
