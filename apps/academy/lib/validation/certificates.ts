/**
 * Form and input rules for certificates and transcripts.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';

// FR-T09. Mirrors create_signing_identity()'s own checks in
// supabase/migrations/20260731910000_certificate_digital_signature.sql. The
// pixel floors are app.min_px_for_mm(45, 300) and app.min_px_for_mm(35, 300)
// — the default anchor boxes at 300 DPI — restated as literals rather than
// imported from lib/certificates/seal.ts, which pulls in node:crypto and has
// no business in a client bundle.
export const SEAL_REQUIRED_DPI = 300;
export const SIGNING_IDENTITY_MIN_WIDTH_PX = { signature: 532, stamp: 414 } as const;

export const createSigningIdentitySchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  holderName: z.string().trim().min(1, 'A name is printed under the signature').max(120),
  designation: z.string().trim().min(1, 'A designation is printed under the signature').max(120),
  validFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .optional()
    .or(z.literal('')),
  signatureWidthPx: z.coerce.number().int().positive(),
  signatureHeightPx: z.coerce.number().int().positive(),
  stampWidthPx: z.coerce.number().int().positive().optional(),
  stampHeightPx: z.coerce.number().int().positive().optional(),
});
export type CreateSigningIdentityInput = z.infer<typeof createSigningIdentitySchema>;

export const retireSigningIdentitySchema = z.object({
  identityId: z.string().uuid(),
  validTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .optional()
    .or(z.literal('')),
});
export type RetireSigningIdentityInput = z.infer<typeof retireSigningIdentitySchema>;

// FR-T01: mirrors public.certificate_type / certificate_language /
// certificate_page_size and create_certificate_template()'s own signature
// in supabase/migrations/20260731860000_certificate_template_designer.sql.
export const CERTIFICATE_TYPES = ['transfer', 'character', 'bonafide'] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];
export const CERTIFICATE_LANGUAGES = ['en', 'ur'] as const;
export type CertificateLanguageCode = (typeof CERTIFICATE_LANGUAGES)[number];
export const CERTIFICATE_PAGE_SIZES = ['A4', 'A5', 'Legal'] as const;
export type CertificatePageSize = (typeof CERTIFICATE_PAGE_SIZES)[number];

// Same shape as chk_cert_template_board: an empty string means "any board",
// which is how a bonafide or character certificate is authored.
const boardCodeSchema = z
  .string()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,23}$/, 'Use capitals, digits and dashes, e.g. FBISE')
  .or(z.literal(''));

export const createCertificateTemplateSchema = z.object({
  certificateType: z.enum(CERTIFICATE_TYPES),
  title: z.string().min(1, 'Required').max(200),
  bodyHtml: z.string().min(1, 'Required').max(50000),
  boardCode: boardCodeSchema.optional(),
  language: z.enum(CERTIFICATE_LANGUAGES),
  pageSize: z.enum(CERTIFICATE_PAGE_SIZES),
  campusId: z.union([z.string().uuid(), z.literal('')]).optional(),
});
export type CreateCertificateTemplateInput = z.infer<typeof createCertificateTemplateSchema>;

export const saveCertificateTemplateSchema = z.object({
  templateId: z.string().uuid(),
  title: z.string().min(1, 'Required').max(200),
  bodyHtml: z.string().min(1, 'Required').max(50000),
  pageSize: z.enum(CERTIFICATE_PAGE_SIZES),
});
export type SaveCertificateTemplateInput = z.infer<typeof saveCertificateTemplateSchema>;

// FR-T03: mirrors issue_transfer_certificate()'s signature in
// supabase/migrations/20260731880000_transfer_certificate_issuance.sql. The
// database re-checks every one of these — the leaving date against the date
// of admission, the enrolment's state, the campus scope — so this exists
// only to keep an obviously incomplete form out of a transaction that would
// consume nothing but still raise.
export const issueTransferCertificateSchema = z.object({
  enrolmentId: z.string().uuid('Choose a student'),
  leavingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a leaving date'),
  reason: z.string().max(500).optional(),
  conduct: z.string().max(120).optional(),
  boardCode: boardCodeSchema.optional(),
  language: z.enum(CERTIFICATE_LANGUAGES),
  overrideReason: z.string().max(500).optional(),
});
export type IssueTransferCertificateInput = z.infer<typeof issueTransferCertificateSchema>;

// FR-T05: mirrors issue_character_certificate()'s own guard and
// chk_conduct_grade in
// supabase/migrations/20260731890000_character_certificate_issuance.sql.
// Both of those still fire — this only keeps an obviously wrong form out of
// a transaction.
export const CHARACTER_CONDUCT_GRADES = ['Excellent', 'Very Good', 'Good', 'Satisfactory'] as const;
export type CharacterConductGrade = (typeof CHARACTER_CONDUCT_GRADES)[number];

const optionalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a full date')
  .or(z.literal(''))
  .optional();

// periodFrom/periodTo are OVERRIDES: left blank, the database derives the
// attendance period from the student's whole enrolment history (AC1).
export const issueCharacterCertificateSchema = z.object({
  studentId: z.string().uuid('Choose a student'),
  conduct: z.enum(CHARACTER_CONDUCT_GRADES, {
    errorMap: () => ({ message: 'Conduct must be Excellent, Very Good, Good or Satisfactory' }),
  }),
  periodFrom: optionalDateSchema,
  periodTo: optionalDateSchema,
  remarks: z.string().max(500).optional(),
  boardCode: boardCodeSchema.optional(),
  language: z.enum(CERTIFICATE_LANGUAGES),
});
export type IssueCharacterCertificateInput = z.infer<typeof issueCharacterCertificateSchema>;

// FR-T08: mirrors revoke_certificate() and set_certificate_replacement() in
// supabase/migrations/20260731900000_certificate_register_immutability.sql.
// The database re-checks all of it — the role, the campus scope, that the
// entry is still live, that the replacement is a live certificate of the
// same type for the same student — and the append-only trigger refuses
// anything these functions did not do, so this only keeps an obviously
// incomplete form out of a transaction.
export const revokeCertificateSchema = z.object({
  issueId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Say why the certificate is being cancelled').max(500),
  replacementIssueId: z.union([z.string().uuid(), z.literal('')]).optional(),
});
export type RevokeCertificateInput = z.infer<typeof revokeCertificateSchema>;

export const setCertificateReplacementSchema = z.object({
  cancelledIssueId: z.string().uuid(),
  replacementIssueId: z.string().uuid('Choose the certificate that replaced it'),
});
export type SetCertificateReplacementInput = z.infer<typeof setCertificateReplacementSchema>;

// AC3's filter: a certificate type and an academic year, optionally one
// campus. The year range is the same one FR-T02's counter accepts.
export const certificateRegisterFilterSchema = z.object({
  campusId: z.union([z.string().uuid(), z.literal('')]).optional(),
  certificateType: z.enum(CERTIFICATE_TYPES),
  academicYear: z.coerce.number().int().min(1900).max(2999),
});
export type CertificateRegisterFilterInput = z.infer<typeof certificateRegisterFilterSchema>;

// FR-J13: cumulative transcript issuance. Mirrors
// supabase/migrations/20260802400400_cumulative_transcript.sql.
export const TRANSCRIPT_PURPOSES = [
  'Transfer Certificate',
  'College admission',
  'Scholarship application',
  'Board registration',
  'Other',
] as const;
export const issueTranscriptSchema = z.object({
  studentId: z.string().uuid(),
  purpose: z.string().trim().min(1, 'Say what the transcript is for').max(200),
});
export type IssueTranscriptInput = z.infer<typeof issueTranscriptSchema>;

// FR-T07: School Leaving Certificate. The database decides eligibility (terminal class, completion status).
export const issueLeavingCertificateSchema = z.object({
  enrolmentId: z.string().uuid('Choose the leaving student'),
  boardCode: boardCodeSchema.optional(),
  language: z.enum(CERTIFICATE_LANGUAGES),
});
export type IssueLeavingCertificateInput = z.infer<typeof issueLeavingCertificateSchema>;
export const certificateRequestDecisionSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(['approve', 'reject']),
  reason: z.string().trim().max(500).optional(),
  language: z.enum(['en', 'ur']).default('en'),
});
export type CertificateRequestDecisionInput = z.input<typeof certificateRequestDecisionSchema>;
