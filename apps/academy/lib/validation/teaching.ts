/**
 * Form and input rules for homework, lesson plans, syllabus coverage and parent-teacher meetings.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import { todayPk } from '../dates';
import './error-map';

// Mirrors create_homework()'s own signature in
// supabase/migrations/20260731570000_homework.sql. dueDate/assignedDate
// stay as plain strings (native <input type="date">, same as this app's
// other date fields) — the DB's own chk_hw_dates constraint plus
// create_homework()'s DUE_BEFORE_ASSIGNED check are the real validation;
// this schema only catches an empty field before it ever reaches the RPC.
export const createHomeworkSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  title: z.string().min(1, 'Required').max(120),
  description: z.string().max(4000, 'Must be 4000 characters or fewer').optional(),
  assignedDate: z.string().min(1, 'Choose a date'),
  dueDate: z.string().min(1, 'Choose a date'),
  // preprocess first: a blank number input reaches RHF as '', which
  // z.coerce.number() turns into 0 (Number('') === 0) — 0 then fails
  // .positive() with no visible error (this field renders none), silently
  // blocking submission for anyone who leaves this genuinely optional
  // field empty. Blank out to undefined before coercion instead.
  estimatedMinutes: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
});
export type CreateHomeworkInput = z.infer<typeof createHomeworkSchema>;

// FR-H06: teacher review of homework submissions.
export const FEEDBACK_CODES = ['excellent', 'good', 'satisfactory', 'needs_improvement', 'incomplete'] as const;
export const checkSubmissionSchema = z.object({
  submissionId: z.string().uuid(),
  feedbackCode: z.enum(FEEDBACK_CODES, { message: 'Choose a feedback' }),
  remark: z.string().trim().max(500, 'Remark can be at most 500 characters').optional(),
  score: z.number().min(0, 'Score cannot be negative').max(999.99).nullable().optional(),
});
export type CheckSubmissionInput = z.infer<typeof checkSubmissionSchema>;
export const bulkCheckSchema = z.object({
  homeworkId: z.string().uuid(),
  submissionIds: z.array(z.string().uuid()).min(1, 'Nothing to check').max(300),
  feedbackCode: z.enum(FEEDBACK_CODES, { message: 'Choose a feedback' }),
  remark: z.string().trim().max(500).optional(),
});
export type BulkCheckInput = z.infer<typeof bulkCheckSchema>;

// FR-H07: non-submission follow-up.
export const notifyNonSubmittersSchema = z.object({
  homeworkId: z.string().uuid(),
  enrolmentIds: z.array(z.string().uuid()).min(1, 'Select at least one student').max(300),
  includeOnLeave: z.boolean().optional(),
});
export type NotifyNonSubmittersInput = z.infer<typeof notifyNonSubmittersSchema>;

// FR-H10: weekly lesson plan.
export const lessonPlanSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a week'),
  objectives: z.string().trim().max(1000, 'At most 1000 characters').optional(),
  resources: z.string().trim().max(1000, 'At most 1000 characters').optional(),
  topicIds: z.array(z.string().uuid()).default([]),
});
export type LessonPlanInput = z.input<typeof lessonPlanSchema>;

// FR-H11: syllabus coverage.
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date');
export const coverageSchema = z
  .object({
    sectionId: z.string().uuid(),
    subjectId: z.string().uuid(),
    unitId: z.string().uuid(),
    status: z.enum(['not_started', 'in_progress', 'completed']),
    startedOn: isoDay.refine((v) => v <= todayPk(), 'The start date cannot be in the future').optional().or(z.literal('')),
    completedOn: isoDay.refine((v) => v <= todayPk(), 'The completion date cannot be in the future').optional().or(z.literal('')),
    periodsUsed: z.number({ message: 'Enter the periods used' }).int('Whole periods only').min(0).max(1000).optional(),
  })
  .refine((v) => !v.startedOn || !v.completedOn || v.completedOn >= v.startedOn, {
    message: 'Completion date cannot precede start date',
    path: ['completedOn'],
  });
export type CoverageInput = z.input<typeof coverageSchema>;

// FR-H12: acknowledged reason for a class-subject that is behind plan.
export const varianceAckSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  reason: z.string().trim().min(3, 'Enter a reason of at least 3 characters').max(300, 'At most 300 characters'),
});
export type VarianceAckInput = z.infer<typeof varianceAckSchema>;

// FR-N11: PTM events and slots.
export const ptmEventSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(120),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the meeting date').refine((v) => v >= todayPk(), 'The meeting date cannot be in the past'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Choose the start time'),
  cutoffHours: z.number({ message: 'Enter the cutoff in hours' }).int('Whole hours only').min(0).max(336),
  opensAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose when booking opens').optional().or(z.literal('')),
  slotMinutes: z.number({ message: 'Enter the slot length' }).int().min(5, 'At least 5 minutes').max(60, 'At most 60 minutes'),
});
export type PtmEventInput = z.input<typeof ptmEventSchema>;
export const ptmSlotsSchema = z
  .object({
    eventId: z.string().uuid(),
    teacherIds: z.array(z.string().uuid()).min(1, 'Choose at least one teacher').max(100),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Choose the first slot time'),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Choose the end time'),
  })
  .refine((v) => v.endTime > v.startTime, { message: 'The end time must be after the start time', path: ['endTime'] });
export type PtmSlotsInput = z.input<typeof ptmSlotsSchema>;
