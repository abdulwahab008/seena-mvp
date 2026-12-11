/**
 * Rules and lists used by more than one module of the app: file limits, shared option lists and small helpers.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';

// Mirrors public.guardian_relationship in
// supabase/migrations/20260730151340_guardians_and_families.sql.
export const GUARDIAN_RELATIONSHIPS = [
  'father', 'mother', 'grandparent', 'uncle', 'aunt', 'sibling', 'legal_guardian', 'other',
] as const;

export const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

// Mirrors public.board.
export const BOARD_LABEL = {
  FBISE: 'Federal Board (FBISE)',
  PUNJAB: 'BISE Punjab',
  SINDH: 'BISE Sindh',
  KPK: 'BISE Khyber Pakhtunkhwa',
  BALOCHISTAN: 'BISE Balochistan',
  AKU_EB: 'Aga Khan University Board',
  CAMBRIDGE: 'Cambridge',
} as const;
// What a counter can take. "adjustment" moves no money, so it is not a way to pay at a counter:
// only the owner records one, with a reason, from the student's own page.
export const COUNTER_PAYMENT_MODES = ['cash', 'bank_challan', 'online', 'cheque'] as const;

// Mirrors create_admission_document()'s own checks in
// supabase/migrations/20260731430000_admission_document_upload.sql, and
// the admission-docs bucket's own file_size_limit/allowed_mime_types.
export const MAX_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024;
export const ALLOWED_DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const MAX_BRANDING_FILE_SIZE = 3 * 1024 * 1024;
export const ALLOWED_BRANDING_MIME_TYPES = ['image/jpeg', 'image/png'] as const;

// Mirrors save_attendance_register()'s own checks in
// supabase/migrations/20260731490000_daily_attendance_register.sql.
export const STUDENT_ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'half_day', 'excused'] as const;

// Day names by day-of-week number, Sunday first.
export const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

// FR-T15: mirrors record_consent() and reserve_consent_evidence_path() in
// supabase/migrations/20260731920000_consent_capture.sql. Every one of
// these is re-checked there — the guardian link, the campus scope, the
// paper-needs-a-scan rule, the file size and type — so this only keeps an
// obviously incomplete form out of a transaction that would raise anyway.
export const CONSENT_DECISIONS = ['granted', 'denied', 'withdrawn'] as const;

export const CONSENT_CHANNELS = ['portal', 'paper', 'counter', 'whatsapp'] as const;

export const recordConsentSchema = z.object({
  studentId: z.string().uuid('Choose a student'),
  purposeCode: z.string().min(1, 'Choose a purpose'),
  guardianId: z.string().uuid('Choose the guardian whose decision this is'),
  decision: z.enum(CONSENT_DECISIONS),
  channel: z.enum(CONSENT_CHANNELS),
});
export type RecordConsentInput = z.infer<typeof recordConsentSchema>;

// Amounts are entered in RUPEES and sent as PAISA: the database stores paisa
// as bigint everywhere (fee_ledger.amount_paisa), and a form that posted
// rupees would be one rounding decision away from disagreeing with it.
export const rupeesToPaisa = (rupees: number): number => Math.round(rupees * 100);

// The board codes, in the order forms list them. Same codes as BOARD_LABEL above.
export const BOARDS = ['FBISE', 'PUNJAB', 'SINDH', 'KPK', 'BALOCHISTAN', 'AKU_EB', 'CAMBRIDGE'] as const;

/** Karachi wall-clock "YYYY-MM-DDTHH:mm" to an ISO instant, or undefined when blank. */
export function karachiLocalToIso(local: string | undefined): string | undefined {
  if (!local) return undefined;
  return new Date(`${local}:00+05:00`).toISOString();
}
// ── Transport and hostel (FR-P01..P06, FR-Q01..Q06) ────────────────────────
// Forms post strings; these schemas shape them before the RPC. Every business
// rule is enforced in the database, not here.
export const tuuid = z.string().uuid('Choose an option from the list');
export const toptUuid = z.string().optional().transform((v) => (v && v.length > 0 ? v : undefined)).pipe(z.string().uuid('Choose an option from the list').optional());
export const tdate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
export const toptDate = z.string().optional().transform((v) => (v && v.length > 0 ? v : undefined)).pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date').optional());
export const toptText = (max: number) => z.string().trim().max(max, `At most ${max} characters`).optional().transform((v) => (v && v.length > 0 ? v : undefined));
export const trupees = (label: string) =>
  z.string().trim().regex(/^\d+(\.\d{1,2})?$/, `Enter ${label} in rupees`).transform(Number).refine((n) => n > 0, `${label} must be above zero`);
export const tint = (label: string, min = 0, max = 10000) =>
  z.string().trim().regex(/^\d+$/, `Enter ${label} as a whole number`).transform(Number).refine((n) => n >= min && n <= max, `${label} must be between ${min} and ${max}`);
export const tbool = z.string().optional().transform((v) => v === 'true' || v === 'on');
export const messOffSchema = z
  .object({ studentId: toptUuid, grNumber: toptText(40), from: tdate, to: tdate, reason: toptText(300) })
  .refine((v) => v.to >= v.from, { message: 'The last day cannot be before the first day', path: ['to'] })
  .refine((v) => v.studentId || v.grNumber, { message: 'Enter the GR number', path: ['grNumber'] });
