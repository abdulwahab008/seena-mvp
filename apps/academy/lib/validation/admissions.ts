/**
 * Form and input rules for admissions: enquiries, applications, tests and offers.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import { todayPk } from '../dates';
import './error-map';
import { keysOf, COUNTER_PAYMENT_MODES, GUARDIAN_RELATIONSHIPS } from './common';

// Mirrors public.enquiry_source in
// supabase/migrations/20260730060512_class_levels_and_enquiries.sql.
export const ENQUIRY_SOURCES = ['walk_in', 'phone', 'web', 'referral', 'other'] as const;

// Phone format itself is enforced by normalize_pk_phone() server-side; the
// referral->referrer requirement mirrors create_enquiry()'s own check, kept
// here too as an earlier, friendlier UX signal.
export const createEnquirySchema = z
  .object({
    campusId: z.string().uuid('Choose a campus'),
    sessionId: z.string().uuid('Choose a session'),
    childName: z.string().min(1, 'Required').max(200),
    childNameUr: z.string().max(200).optional(),
    dob: z.string().min(1, 'Required').refine((v) => v < todayPk(), 'Date of birth must be in the past').refine((v) => Number(v.slice(0, 4)) >= Number(todayPk().slice(0, 4)) - 30, 'Check the date of birth: the child would be over 30'),
    classAppliedId: z.string().uuid('Choose a class'),
    parentName: z.string().min(1, 'Required').max(200),
    parentCnic: z.string().max(20).optional(),
    phone: z.string().min(1, 'Required'),
    whatsappOptIn: z.boolean(),
    source: z.enum(ENQUIRY_SOURCES),
    referrerName: z.string().max(200).optional(),
    ageOverrideReason: z.string().max(500).optional(),
  })
  .refine((v) => v.source !== 'referral' || !!v.referrerName?.trim(), {
    message: 'Referrer required for referral enquiries',
    path: ['referrerName'],
  });
export type CreateEnquiryInput = z.infer<typeof createEnquirySchema>;

export const FOLLOWUP_CHANNEL_LABEL = { call: 'Phone call', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', in_person: 'In person' } as const;
export const FOLLOWUP_OUTCOME_LABEL = {
  connected: 'Spoke to them',
  no_answer: 'No answer',
  wrong_number: 'Wrong number',
  call_later: 'Call again later',
  visit_scheduled: 'Visit booked',
  not_interested: 'Not interested',
} as const;
export const scheduleFollowupSchema = z.object({
  dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose when to follow up').refine((v) => new Date(`${v}:00+05:00`) > new Date(), 'The follow-up must be in the future'),
  channel: z.enum(keysOf(FOLLOWUP_CHANNEL_LABEL), { errorMap: () => ({ message: 'Choose how to follow up' }) }),
});
export const completeFollowupSchema = z.object({
  outcome: z.enum(keysOf(FOLLOWUP_OUTCOME_LABEL), { errorMap: () => ({ message: 'Choose what happened' }) }),
  note: z.string().trim().max(500).optional(),
});

// Mirrors public.academic_group in
// supabase/migrations/20260730163812_admissions_pipeline.sql.
export const ACADEMIC_GROUPS = ['pre_medical', 'pre_engineering', 'computer_science', 'commerce', 'arts'] as const;

// Mirrors fn_submit_application()'s own "group required for classes 9-12"
// check — a group given for a lower class is harmlessly cleared server-side,
// so there's no client-side conditional here either.
export const submitApplicationSchema = z.object({
  enquiryId: z.string().uuid(),
  groupApplied: z.enum(ACADEMIC_GROUPS).optional(),
});
export type SubmitApplicationInput = z.infer<typeof submitApplicationSchema>;

// Mirrors fn_issue_offer()'s own checks in
// supabase/migrations/20260730163812_admissions_pipeline.sql — the RPC
// (seat availability) is the real gate, this is the earlier UX floor.
export const issueOfferSchema = z.object({
  applicationId: z.string().uuid(),
  feeAmount: z.coerce.number().positive('Enter a fee amount'),
});
export type IssueOfferInput = z.infer<typeof issueOfferSchema>;

// Mirrors public.offer_decline_reason in the same migration.
export const OFFER_DECLINE_REASONS = ['fee_too_high', 'chose_other_school', 'relocation', 'distance', 'other'] as const;

// Mirrors fn_respond_to_offer()'s DECLINE_REASON_REQUIRED check.
export const respondToOfferSchema = z
  .object({
    offerId: z.string().uuid(),
    response: z.enum(['accepted', 'declined']),
    declineReason: z.enum(OFFER_DECLINE_REASONS).optional(),
  })
  .refine((v) => v.response !== 'declined' || !!v.declineReason, {
    message: 'Choose a reason for declining',
    path: ['declineReason'],
  });
export type RespondToOfferInput = z.infer<typeof respondToOfferSchema>;

export const DOCUMENT_TYPES = [
  'birth_certificate',
  'transfer_certificate',
  'passport_photo',
  'b_form',
  'previous_report_card',
  'medical_certificate',
  'other',
] as const;
export const DOC_STATUSES = ['pending', 'uploaded', 'verified', 'rejected', 'promised'] as const;

// Mirrors set_document_requirement()'s own checks in
// supabase/migrations/20260731370000_admission_document_checklist.sql.
export const setDocumentRequirementSchema = z
  .object({
    campusId: z.string().uuid('Choose a campus'),
    minClassOrdinal: z.coerce.number({ message: 'Choose the starting class' }).int(),
    maxClassOrdinal: z.coerce.number({ message: 'Choose the ending class' }).int(),
    docType: z.enum(DOCUMENT_TYPES),
    isMandatory: z.boolean(),
    minCount: z.coerce.number().int().positive('Must be at least 1'),
  })
  .refine((v) => v.minClassOrdinal <= v.maxClassOrdinal, {
    message: 'The starting class must be at or before the ending class',
    path: ['maxClassOrdinal'],
  });
export type SetDocumentRequirementInput = z.infer<typeof setDocumentRequirementSchema>;

// Mirrors set_document_submission()'s own PROMISED_DEADLINE_* checks.
export const setDocumentSubmissionSchema = z
  .object({
    applicationId: z.string().uuid(),
    docType: z.enum(DOCUMENT_TYPES),
    status: z.enum(DOC_STATUSES),
    uploadedCount: z.coerce.number().int().nonnegative().optional(),
    promisedDeadline: z.string().optional().refine((v) => !v || v >= todayPk(), 'The deadline cannot be in the past'),
  })
  .refine((v) => v.status !== 'promised' || !!v.promisedDeadline, {
    message: 'A promised document needs a deadline',
    path: ['promisedDeadline'],
  });
export type SetDocumentSubmissionInput = z.infer<typeof setDocumentSubmissionSchema>;

// Mirrors create_test_sitting()'s own checks in
// supabase/migrations/20260731380000_admission_test_sitting.sql.
export const createTestSittingSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  sessionId: z.string().uuid('Choose a session'),
  classLevelId: z.string().uuid('Choose a class'),
  startsAt: z.string().min(1, 'Choose a date and time').refine((v) => new Date(`${v}:00+05:00`) > new Date(), 'The sitting must be in the future'),
  capacity: z.coerce.number().int().positive('Must be at least 1'),
  venue: z.string().max(200, 'Keep the venue under 200 characters').optional(),
});
export type CreateTestSittingInput = z.infer<typeof createTestSittingSchema>;

export const allocateTestSeatSchema = z.object({
  sittingId: z.string().uuid(),
  applicationId: z.string().uuid('Choose an application'),
});
export type AllocateTestSeatInput = z.infer<typeof allocateTestSeatSchema>;

export const TEST_ATTENDANCES = ['pending', 'present', 'absent'] as const;

// Mirrors set_test_score()'s own chk_score_range check constraint in
// supabase/migrations/20260731400000_admission_test_scores_merit.sql.
export const setTestScoreSchema = z
  .object({
    candidateId: z.string().uuid(),
    subjectCode: z.string().trim().toUpperCase().min(1, 'Required').max(50),
    obtained: z.coerce.number().min(0, 'Cannot be negative'),
    total: z.coerce.number().positive('Must be more than 0'),
  })
  .refine((v) => v.obtained <= v.total, { message: 'Obtained cannot exceed total', path: ['obtained'] });
export type SetTestScoreInput = z.infer<typeof setTestScoreSchema>;

export const setTestAttendanceSchema = z.object({
  candidateId: z.string().uuid(),
  attendance: z.enum(TEST_ATTENDANCES),
});
export type SetTestAttendanceInput = z.infer<typeof setTestAttendanceSchema>;

// Mirrors book_interview()'s own END_MUST_BE_AFTER_START check in
// supabase/migrations/20260731410000_admission_interview_booking.sql.
export const bookInterviewSchema = z
  .object({
    applicationId: z.string().uuid('Choose an application'),
    panelUserId: z.string().uuid('Choose a panel member'),
    startsAt: z.string().min(1, 'Choose a start time').refine((v) => new Date(`${v}:00+05:00`) > new Date(), 'The interview must be in the future'),
    endsAt: z.string().min(1, 'Choose an end time'),
    venue: z.string().max(200).optional(),
  })
  .refine((v) => !v.startsAt || !v.endsAt || v.endsAt > v.startsAt, {
    message: 'End time must be after the start time',
    path: ['endsAt'],
  });
export type BookInterviewInput = z.infer<typeof bookInterviewSchema>;

export const cancelInterviewSchema = z.object({ interviewId: z.string().uuid() });
export type CancelInterviewInput = z.infer<typeof cancelInterviewSchema>;

export const INTERVIEW_CRITERIA = [
  'communication',
  'confidence',
  'academic_readiness',
  'parental_engagement',
  'overall_impression',
] as const;
export const INTERVIEW_RECOMMENDATIONS = ['accept', 'waitlist', 'reject'] as const;

// Mirrors submit_interview_scorecard()'s own MISSING_CRITERIA check —
// whether a justification is mandatory depends on the applicant's merit
// rank (server-side only, see fn_is_merit_override in
// supabase/migrations/20260731420000_admission_interview_scorecard.sql),
// so this schema can't pre-validate that part; the server error surfaces it.
const criterionScore = z.coerce.number().int().min(1).max(5);
export const submitScorecardSchema = z.object({
  interviewId: z.string().uuid(),
  scores: z.object({
    communication: criterionScore,
    confidence: criterionScore,
    academic_readiness: criterionScore,
    parental_engagement: criterionScore,
    overall_impression: criterionScore,
  }),
  recommendation: z.enum(INTERVIEW_RECOMMENDATIONS),
  justification: z.string().max(2000).optional(),
});
export type SubmitScorecardInput = z.infer<typeof submitScorecardSchema>;
export const B_FORM_NO_REGEX = /^[0-9]{5}-[0-9]{7}-[0-9]$/;

export const uploadDocumentSchema = z.object({
  applicationId: z.string().uuid(),
  docType: z.enum(DOCUMENT_TYPES),
  bFormNo: z.string().regex(B_FORM_NO_REGEX, 'Must be 13 digits, e.g. 42101-1234567-8').optional().or(z.literal('')),
});
export type UploadDocumentInput = z.infer<typeof uploadDocumentSchema>;

export const rejectDocumentSchema = z.object({
  documentId: z.string().uuid(),
  reason: z.string().min(1, 'A reason is required'),
});
export type RejectDocumentInput = z.infer<typeof rejectDocumentSchema>;

// Mirrors submit_public_enquiry()'s own checks in
// supabase/migrations/20260731440000_public_enquiry_form.sql.
export const publicEnquirySchema = z.object({
  childName: z.string().min(1, "Child's name is required").max(200),
  childNameUr: z.string().max(200).optional(),
  dob: z.string().min(1, 'Date of birth is required'),
  classCode: z.string().min(1, 'Choose a class'),
  parentName: z.string().min(1, "Parent/guardian's name is required").max(200),
  phone: z.string().min(1, 'Phone number is required'),
  whatsappOptIn: z.boolean().default(false),
});
export type PublicEnquiryInput = z.infer<typeof publicEnquirySchema>;

// Mirrors record_admission_fee_payment()'s own checks in
// supabase/migrations/20260731460000_gate_enrolment_on_admission_fee.sql.
export const recordAdmissionFeePaymentSchema = z.object({
  offerId: z.string().uuid(),
  amountRupees: z.coerce.number().positive('Enter an amount'),
  mode: z.enum(COUNTER_PAYMENT_MODES),
  referenceNo: z.string().max(100).optional(),
});
export type RecordAdmissionFeePaymentInput = z.infer<typeof recordAdmissionFeePaymentSchema>;

export const waiveAdmissionFeeSchema = z.object({
  offerId: z.string().uuid(),
  reason: z.string().min(10, 'Explain the waiver in at least 10 characters'),
});
export type WaiveAdmissionFeeInput = z.infer<typeof waiveAdmissionFeeSchema>;

export const enrolFromOfferSchema = z
  .object({
    offerId: z.string().uuid(),
    sectionId: z.string().uuid('Choose a section'),
    gender: z.enum(['male', 'female', 'other']),
    paymentId: z.string().uuid().optional(),
    waiverId: z.string().uuid().optional(),
    // Who the parent on the enquiry is to the child. When it is the father his name is the
    // father's name; for anyone else the father's name is asked for.
    guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS).optional(),
    fatherNameEn: z.string().max(200).optional(),
  })
  .refine((v) => Boolean(v.paymentId) !== Boolean(v.waiverId), {
    message: 'Choose exactly one payment or waiver to enrol with',
    path: ['paymentId'],
  })
  .refine((v) => !v.guardianRelationship || v.guardianRelationship === 'father' || Boolean(v.fatherNameEn?.trim()), {
    message: "Enter the father's name",
    path: ['fatherNameEn'],
  });
export type EnrolFromOfferInput = z.infer<typeof enrolFromOfferSchema>;

// Mirrors app.fn_close_application()'s own checks in
// supabase/migrations/20270106020000_audit_admissions.sql.
export const closeApplicationSchema = z.object({
  applicationId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(500),
});

export const resolveGuardianClaimSchema = z.object({
  claimId: z.string().uuid(),
  approve: z.boolean(),
  note: z.string().trim().max(500).optional(),
});
export type ResolveGuardianClaimInput = z.infer<typeof resolveGuardianClaimSchema>;
