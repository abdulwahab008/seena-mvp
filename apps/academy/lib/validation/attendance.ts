/**
 * Form and input rules for attendance.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';
import { STUDENT_ATTENDANCE_STATUSES } from './common';

// Mirrors rpc_bulk_mark_attendance()'s own signature in
// supabase/migrations/20260731500000_bulk_mark_attendance.sql —
// exceptions only; every un-listed active enrolment defaults to present.
export const bulkMarkAttendanceSchema = z.object({
  sectionId: z.string().uuid(),
  attendanceDate: z.string().min(1, 'Choose a date'),
  exceptions: z.array(
    z.object({ enrolmentId: z.string().uuid(), status: z.enum(STUDENT_ATTENDANCE_STATUSES), arrivalTime: z.string().optional() })
  ),
});
export type BulkMarkAttendanceInput = z.infer<typeof bulkMarkAttendanceSchema>;

// A missed register filled in after the day locked: the same marks, plus why it was missed.
export const backfillRegisterSchema = bulkMarkAttendanceSchema.extend({
  reason: z.string().trim().min(10, 'Say why the register was missed, in at least 10 characters').max(500, 'Keep the reason under 500 characters'),
});
export type BackfillRegisterInput = z.infer<typeof backfillRegisterSchema>;

// FR-G05: the same payload, plus the two facts a queued submission
// carries that a live one does not — the key that makes replaying it
// exactly-once, and the device clock reading from when it was captured.
export const syncQueuedRegisterSchema = bulkMarkAttendanceSchema.extend({
  idempotencyKey: z.string().uuid(),
  capturedAt: z.string().datetime(),
});
export type SyncQueuedRegisterInput = z.infer<typeof syncQueuedRegisterSchema>;

// Mirrors request_attendance_correction()'s own checks in
// supabase/migrations/20260731520000_attendance_correction_approval.sql
// and 20260731690000_attendance_correction_request_hardening.sql (FR-G10's
// own 15-character minimum, tightened from FR-G11's original 10).
export const requestAttendanceCorrectionSchema = z.object({
  enrolmentId: z.string().uuid(),
  attendanceDate: z.string().min(1, 'Choose a date'),
  newStatus: z.enum(STUDENT_ATTENDANCE_STATUSES),
  reason: z.string().min(15, 'Explain the correction in at least 15 characters'),
});
export type RequestAttendanceCorrectionInput = z.infer<typeof requestAttendanceCorrectionSchema>;

export const decideAttendanceCorrectionSchema = z.object({
  correctionId: z.string().uuid(),
  note: z.string().min(10, 'Explain the decision in at least 10 characters'),
});
export type DecideAttendanceCorrectionInput = z.infer<typeof decideAttendanceCorrectionSchema>;

// Mirrors compute_month_attendance()'s own signature in
// supabase/migrations/20260731530000_monthly_attendance_summary.sql.
export const recomputeMonthlyAttendanceSchema = z.object({
  campusId: z.string().uuid(),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
export type RecomputeMonthlyAttendanceInput = z.infer<typeof recomputeMonthlyAttendanceSchema>;

// Mirrors dispatch_absentee_notifications()'s own signature in
// supabase/migrations/20260731540000_absentee_sms_notification.sql.
export const dispatchAbsenteeNotificationsSchema = z.object({
  campusId: z.string().uuid(),
  date: z.string().min(1, 'Choose a date'),
});
export type DispatchAbsenteeNotificationsInput = z.infer<typeof dispatchAbsenteeNotificationsSchema>;

// FR-G03: period-wise attendance.
export const periodAttendanceSchema = z.object({
  slotId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  marks: z.array(z.object({ enrolmentId: z.string().uuid(), status: z.enum(['present', 'absent', 'late', 'half_day', 'excused']) })).min(1, 'No students to mark').max(300),
});
export type PeriodAttendanceInput = z.infer<typeof periodAttendanceSchema>;

// FR-G16: closing an attendance shortage warning.
export const closeShortageSchema = z.object({
  warningId: z.string().uuid(),
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(300),
});
export type CloseShortageInput = z.infer<typeof closeShortageSchema>;
