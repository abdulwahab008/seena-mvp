/**
 * Form and input rules for student records, houses and consent.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import { todayPk } from '../dates';
import './error-map';
import { GUARDIAN_RELATIONSHIPS, keysOf, CONSENT_DECISIONS, CONSENT_CHANNELS } from './common';

// Mirrors create_student()'s own checks in
// supabase/migrations/20260730121905_students.sql — B-Form normalization
// and the DOB sanity check are the DB's job; this is the earlier UX floor.
export const createStudentSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  nameEn: z.string().min(1, 'Required').max(200),
  nameUr: z.string().max(200).optional(),
  dob: z.string().min(1, 'Required'),
  gender: z.enum(['male', 'female', 'other']),
  fatherNameEn: z.string().max(200).optional(),
  fatherNameUr: z.string().max(200).optional(),
  bFormNo: z
    .string()
    .max(20)
    .refine((v) => v.trim() === '' || v.replace(/\D/g, '').length === 13, 'B-Form number must have 13 digits.')
    .optional(),
  sectionId: z.string().uuid('Choose a class').optional().or(z.literal('')),
});
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const linkGuardianSchema = z.object({
  nameEn: z.string().min(1, 'Required').max(200),
  cnic: z.string().max(20).optional(),
  phone: z.string().max(20).optional(),
  relationship: z.enum(GUARDIAN_RELATIONSHIPS),
  isPrimary: z.boolean(),
  receivesBilling: z.boolean(),
  mayCollectChild: z.boolean(),
});
export type LinkGuardianInput = z.infer<typeof linkGuardianSchema>;

export const enrolStudentSchema = z.object({ sectionId: z.string().uuid('Choose a section') });
export type EnrolStudentInput = z.infer<typeof enrolStudentSchema>;

export const WITHDRAWAL_REASON_CODES = ['relocation', 'transfer_out', 'fee_default', 'long_absence', 'medical', 'disciplinary', 'other'] as const;
export const WITHDRAWAL_REASON_LABEL: Record<(typeof WITHDRAWAL_REASON_CODES)[number], string> = {
  relocation: 'Family moved away',
  transfer_out: 'Moved to another school',
  fee_default: 'Fees not paid',
  long_absence: 'Long absence',
  medical: 'Medical',
  disciplinary: 'Disciplinary',
  other: 'Other',
};
export const withdrawStudentSchema = z.object({
  leavingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the leaving date'),
  reason: z.enum(WITHDRAWAL_REASON_CODES, { errorMap: () => ({ message: 'Choose a reason' }) }),
  note: z.string().trim().max(500).optional(),
});

export const readmitStudentSchema = z.object({
  sectionId: z.string().uuid('Choose a section'),
  overrideReason: z.string().trim().max(500).optional(),
});

// Mirrors public.disability_type.
export const DISABILITY_LABEL = {
  none: 'None',
  visual_impairment: 'Visual impairment',
  hearing_impairment: 'Hearing impairment',
  physical_disability: 'Physical disability',
  learning_disability: 'Learning disability',
  speech_impairment: 'Speech impairment',
  autism_spectrum: 'Autism spectrum',
  other: 'Other',
} as const;
const list = z
  .string()
  .max(500)
  .transform((v) => v.split(',').map((x) => x.trim()).filter(Boolean));
export const studentMedicalSchema = z.object({
  allergies: list,
  conditions: list,
  medications: list,
  disabilityType: z.enum(keysOf(DISABILITY_LABEL)),
  hasCriticalAllergy: z.boolean(),
  emergencyContactName: z.string().trim().max(100),
  emergencyContactPhone: z.string().trim().regex(/^(\+?\d[\d\s-]{6,18})?$/, 'Enter a phone number'),
});

// Mirrors propose_fee_plan_override()'s own REASON_REQUIRED check.
export const proposeFeePlanOverrideSchema = z.object({
  lineId: z.string().uuid(),
  amountRupees: z.coerce.number().nonnegative('Enter an amount'),
  reason: z.string().min(1, 'A reason is required').max(500),
});
export type ProposeFeePlanOverrideInput = z.infer<typeof proposeFeePlanOverrideSchema>;

// Mirrors request_concession_award()'s own checks in
// supabase/migrations/20260731090000_concession_awards.sql.
export const requestConcessionAwardSchema = z
  .object({
    schemeId: z.string().uuid('Choose a scheme'),
    value: z.coerce.number().nonnegative('Enter a value'),
    effectiveFrom: z.string().min(1, 'Required'),
    effectiveTo: z.string().min(1, 'Required'),
    documentPath: z.string().max(500).optional(),
  })
  .refine((v) => v.effectiveTo > v.effectiveFrom, {
    message: 'End date must be after the start date',
    path: ['effectiveTo'],
  });
export type RequestConcessionAwardInput = z.infer<typeof requestConcessionAwardSchema>;

// Mirrors decide_concession_award()'s REJECTION_REASON_TOO_SHORT check.
export const decideConcessionAwardSchema = z
  .object({
    awardId: z.string().uuid(),
    approve: z.boolean(),
    rejectionReason: z.string().max(500).optional(),
  })
  .refine((v) => v.approve || (v.rejectionReason?.trim().length ?? 0) >= 10, {
    message: 'Rejection reason must be at least 10 characters',
    path: ['rejectionReason'],
  });
export type DecideConcessionAwardInput = z.infer<typeof decideConcessionAwardSchema>;

export const LEDGER_ENTRY_TYPES = ['charge', 'concession', 'late_fee', 'payment', 'refund', 'adjustment', 'write_off'] as const;
export const LEDGER_DIRECTIONS = ['debit', 'credit'] as const;

// Mirrors post_ledger_entry()'s own checks in
// supabase/migrations/20260731100000_fee_ledger.sql.
// A debit of one of these types only adds to what a family owes, so the accountant may post it
// alone. Every other hand-written entry needs the owner and a written reason.
export const LEDGER_DESK_DEBIT_TYPES = ['charge', 'late_fee', 'adjustment'] as const;
export function ledgerEntryNeedsOwner(entryType: string, direction: string): boolean {
  return !(direction === 'debit' && (LEDGER_DESK_DEBIT_TYPES as readonly string[]).includes(entryType));
}

export const postLedgerEntrySchema = z
  .object({
    entryType: z.enum(LEDGER_ENTRY_TYPES),
    amountRupees: z.coerce.number().positive('Enter an amount'),
    direction: z.enum(LEDGER_DIRECTIONS),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => !ledgerEntryNeedsOwner(v.entryType, v.direction) || (v.reason?.length ?? 0) >= 15, {
    message: 'Write the reason for this entry (at least 15 characters)',
    path: ['reason'],
  });
export type PostLedgerEntryInput = z.infer<typeof postLedgerEntrySchema>;

// Mirrors reverse_ledger_entry()'s REASON_TOO_SHORT check.
export const reverseLedgerEntrySchema = z.object({
  ledgerId: z.string().uuid(),
  reason: z.string().min(15, 'Reason must be at least 15 characters').max(500),
});
export type ReverseLedgerEntryInput = z.infer<typeof reverseLedgerEntrySchema>;

// Mirrors reverse_payment()'s REASON_TOO_SHORT check.
export const reversePaymentSchema = z.object({
  paymentId: z.string().uuid(),
  reason: z.string().trim().min(15, 'Write why, in at least 15 characters').max(500),
});


export const FEE_PAYMENT_MODES = ['cash', 'bank_challan', 'online', 'cheque', 'adjustment'] as const;

// Mirrors record_payment()'s own checks in
// supabase/migrations/20260731250000_payment_allocation_waterfall.sql.
export const recordPaymentSchema = z
  .object({
    amountRupees: z.coerce.number().positive('Enter an amount'),
    mode: z.enum(FEE_PAYMENT_MODES),
    referenceNo: z.string().max(100).optional(),
  })
  .refine((v) => v.mode !== 'adjustment' || (v.referenceNo?.trim().length ?? 0) >= 10, {
    message: 'Write the reason for the adjustment in the reference (at least 10 characters)',
    path: ['referenceNo'],
  });
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

// FR-A06: session rollover and promotion engine. Mirrors
// start_session_rollover()'s own SAME_SESSION check in
// supabase/migrations/20260731810000_session_rollover_and_promotion.sql.
export const startRolloverSchema = z
  .object({
    campusId: z.string().uuid('Choose a campus'),
    fromSessionId: z.string().uuid('Choose the source session'),
    toSessionId: z.string().uuid('Choose the target session'),
  })
  .refine((v) => v.fromSessionId !== v.toSessionId, {
    message: 'The source and target sessions must be different',
    path: ['toSessionId'],
  });
export type StartRolloverInput = z.infer<typeof startRolloverSchema>;

// Mirrors set_student_elective_choice()'s own signature in
// supabase/migrations/20260731670000_section_double_booking_prevention.sql.
export const setStudentElectiveChoiceSchema = z.object({
  sessionId: z.string().uuid(),
  classLevelId: z.string().uuid(),
  electiveBucket: z.coerce.number().int(),
  subjectId: z.string().uuid('Choose a subject'),
});
export type SetStudentElectiveChoiceInput = z.infer<typeof setStudentElectiveChoiceSchema>;
export type ConsentDecision = (typeof CONSENT_DECISIONS)[number];
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

export const buildGalleryExportSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  sectionId: z.union([z.string().uuid(), z.literal('')]).optional(),
});
export type BuildGalleryExportInput = z.infer<typeof buildGalleryExportSchema>;

// FR-C06: houses.
export const houseSchema = z.object({
  name: z.string().trim().min(1, 'Enter a house name').max(60),
  colourHex: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a colour'),
  motto: z.string().trim().max(120, 'Keep the motto under 120 characters').optional(),
});
export type HouseInput = z.infer<typeof houseSchema>;
export const houseMoveSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number'),
  houseId: z.string().uuid('Choose a house'),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date the move takes effect'),
});
export type HouseMoveInput = z.infer<typeof houseMoveSchema>;
export const housePointsSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number'),
  points: z.number({ message: 'Enter the points' }).int('Whole points only').min(-100, 'At most 100 points can be taken away').max(1000, 'At most 1000 points at a time').refine((n) => n !== 0, 'Points cannot be zero'),
  awardedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date').refine((v) => v <= todayPk(), 'Points cannot be dated in the future'),
  category: z.enum(['sports', 'academic', 'discipline', 'other']),
  note: z.string().trim().max(200, 'Keep the note under 200 characters').optional(),
});
export type HousePointsInput = z.infer<typeof housePointsSchema>;
