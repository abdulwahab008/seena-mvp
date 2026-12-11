/**
 * Form and input rules for sign-in, guardian accounts and the parent portal.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';

// Format itself is enforced by normalize_pk_phone() server-side (which
// knows the actual accepted input shapes) — this is just a non-empty floor.
export const otpPhoneSchema = z.object({ phone: z.string().min(1, 'Required') });
export type OtpPhoneInput = z.infer<typeof otpPhoneSchema>;

export const otpCodeSchema = z.object({
  code: z
    .string()
    .length(6, 'Enter the 6-digit code')
    .regex(/^\d{6}$/, 'Digits only'),
});
export type OtpCodeInput = z.infer<typeof otpCodeSchema>;

// FR-N01: the anonymous guardian claim form. The CNIC is never asked for in
// full — six digits are enough to match and far less to leak.
export const guardianClaimSchema = z.object({
  schoolCode: z
    .string()
    .trim()
    .min(3, 'Enter your school code')
    .max(50, 'Enter your school code')
    .transform((s) => s.toLowerCase()),
  grNumber: z
    .string()
    .trim()
    .max(30, 'Enter the GR number')
    .regex(/\d/, 'Enter the GR number'),
  cnicLast6: z.string().trim().regex(/^\d{6}$/, 'Enter the last 6 digits of your CNIC'),
});
export type GuardianClaimInput = z.input<typeof guardianClaimSchema>;
export type GuardianClaimParsed = z.output<typeof guardianClaimSchema>;

// FR-G07: leave application. Messages are portal message keys, rendered in the parent's language.
export const leaveApplicationSchema = z
  .object({
    enrolmentId: z.string().uuid('leave.errChooseChild'),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'leave.errDates'),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'leave.errDates'),
    category: z.enum(['medical', 'family', 'travel', 'religious', 'other']),
    remarks: z.string().max(500, 'leave.errRemarks').optional(),
  })
  .refine((v) => v.toDate >= v.fromDate, { path: ['toDate'], message: 'leave.errEndBeforeStart' });
export type LeaveApplicationInput = z.infer<typeof leaveApplicationSchema>;

// FR-T06: bonafide certificate request. "Other" needs a real justification (15+ characters), matching the table's CHECK.
export const BONAFIDE_PURPOSES = ['passport', 'bank', 'embassy/visa', 'school_admission', 'scholarship', 'other'] as const;
export const certificateRequestSchema = z
  .object({
    studentId: z.string().uuid('Choose a child'),
    purpose: z.enum(BONAFIDE_PURPOSES, { message: 'Choose what the certificate is for' }),
    justification: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.purpose !== 'other' || (v.justification ?? '').length >= 15, {
    message: 'Please explain in at least 15 characters',
    path: ['justification'],
  });
export type CertificateRequestInput = z.input<typeof certificateRequestSchema>;
