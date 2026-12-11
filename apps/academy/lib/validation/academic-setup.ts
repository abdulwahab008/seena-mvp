/**
 * Form and input rules for academic setup: campuses, sessions, classes, subjects, bell times and the timetable.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';
import { keysOf, BOARD_LABEL, STUDENT_ATTENDANCE_STATUSES, tuuid } from './common';

// Mirrors campus.code's implicit format (upper-cased, unique per tenant) —
// no DB regex constraint exists yet, this is the app-side floor.
export const campusCodeSchema = z
  .string()
  .min(2, 'At least 2 characters')
  .max(10, 'At most 10 characters')
  .regex(/^[A-Za-z0-9]+$/, 'Letters and numbers only');

export const createCampusSchema = z.object({
  code: campusCodeSchema,
  name: z.string().min(1, 'Required').max(200),
  city: z.string().max(100).optional(),
});
export type CreateCampusInput = z.infer<typeof createCampusSchema>;

export const createSessionSchema = z
  .object({
    name: z.string().min(1, 'Required').max(100),
    startsOn: z.string().min(1, 'Required'),
    endsOn: z.string().min(1, 'Required'),
  })
  .refine((v) => v.endsOn > v.startsOn, { message: 'End date must be after start date', path: ['endsOn'] });
export type CreateSessionInput = z.infer<typeof createSessionSchema>;

// Mirrors set_academic_terms()'s validation in
// supabase/migrations/20260729155339_session_lifecycle_and_terms.sql —
// client-side check is a UX nicety, the function is the real gate.
export const termSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a term name').max(100),
    startsOn: z.string().min(1, 'Choose a start date'),
    endsOn: z.string().min(1, 'Choose an end date'),
    weightage: z.coerce.number().min(0.01, 'Weight must be more than 0').max(100, 'Weight is at most 100'),
  })
  .refine((t) => !t.startsOn || !t.endsOn || t.endsOn >= t.startsOn, { message: 'A term must end after it starts', path: ['endsOn'] });
export const termsSchema = z
  .object({ terms: z.array(termSchema).min(1, 'At least one term').max(4, 'At most 4 terms') })
  .refine((v) => Math.round(v.terms.reduce((s, t) => s + t.weightage, 0) * 100) / 100 === 100, {
    message: 'Weightages must sum to exactly 100',
    path: ['terms'],
  })
  .refine(
    (v) => v.terms.every((a, i) => v.terms.every((b, j) => j <= i || a.endsOn < b.startsOn || b.endsOn < a.startsOn)),
    { message: 'Terms must not overlap', path: ['terms'] },
  );
export type TermsInput = z.infer<typeof termsSchema>;
export const streamSchema = z.object({
  code: z.string().trim().min(1, 'Enter a code').max(20),
  nameEn: z.string().trim().min(1, 'Enter a name').max(100),
  nameUr: z.string().trim().max(100).optional(),
  board: z.enum(keysOf(BOARD_LABEL), { errorMap: () => ({ message: 'Choose a board' }) }),
  fromOrdinal: z.coerce.number({ message: 'Choose the first class' }).int().min(1, 'Choose the first class').max(32767),
});
export const sectionStreamSchema = z.object({ sectionId: z.string().uuid('Choose a section'), streamId: z.string().uuid().or(z.literal('')).optional() });
export const markPrecisionSchema = z.object({ campusId: z.string().uuid('Choose a campus'), precision: z.enum(['0', '1', '2'], { errorMap: () => ({ message: 'Choose decimal places' }) }) });
const optCap = (max: number, msg: string) => z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ message: msg }).int(msg).min(1, msg).max(max, msg).optional());
export const homeworkLoadSchema = z
  .object({
    campusId: z.string().uuid('Choose a campus'),
    maxAssignments: optCap(20, 'Enter 1 to 20 assignments'),
    maxMinutes: optCap(600, 'Enter 1 to 600 minutes'),
  })
  .refine((v) => v.maxAssignments !== undefined || v.maxMinutes !== undefined, { message: 'Set at least one limit' });
export const homeworkNotificationCapSchema = z.object({ cap: z.coerce.number({ message: 'Enter a number from 0 to 5000' }).int().min(0, 'Enter a number from 0 to 5000').max(5000, 'Enter a number from 0 to 5000') });
export const subjectBoardCodeSchema = z.object({ subjectId: z.string().uuid('Choose a subject'), board: z.enum(keysOf(BOARD_LABEL), { errorMap: () => ({ message: 'Choose a board' }) }), code: z.string().trim().min(1, 'Enter the board code').max(20) });

// Mirrors upsert_class_subject()'s own checks in
// supabase/migrations/20260730103544_class_subject_map.sql /
// 20260731310000_module_e_review_fixes.sql (weekly periods 1-12,
// elective subjects need a bucket). An empty text input arrives as '',
// which Number() coerces to 0 rather than undefined — preprocessed to
// undefined first so an unset optional field doesn't fail .positive().
const optionalPositiveInt = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? undefined : Number(v)),
  z.number().int().positive().optional(),
);
export const upsertClassSubjectSchema = z
  .object({
    subjectId: z.string().uuid('Choose a subject'),
    weeklyPeriods: z.coerce.number().int().min(1, 'Must be at least 1').max(12, 'Must be at most 12'),
    isCompulsory: z.boolean(),
    electiveBucket: optionalPositiveInt,
    chooseN: optionalPositiveInt,
  })
  .refine((v) => v.isCompulsory || v.electiveBucket !== undefined, {
    message: 'Elective subjects need a bucket number',
    path: ['electiveBucket'],
  });
export type UpsertClassSubjectInput = z.infer<typeof upsertClassSubjectSchema>;

export const ROOM_TYPES = ['CLASSROOM', 'SCIENCE_LAB', 'COMPUTER_LAB', 'HALL', 'LIBRARY', 'PRAYER_AREA'] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

// Mirrors create_room()'s own checks in
// supabase/migrations/20260731320000_room_registry.sql — room codes are
// only unique per campus (the DB's uq_room_campus_code), not checked here.
export const createRoomSchema = z.object({
  code: z.string().min(1, 'Required').max(50),
  name: z.string().min(1, 'Required').max(200),
  roomType: z.enum(ROOM_TYPES),
  capacity: z.coerce.number().int().positive('Must be at least 1'),
  blockLabel: z.string().max(100).optional(),
});
export type CreateRoomInput = z.infer<typeof createRoomSchema>;

// Mirrors declare_competency()'s own INVALID_ORDINAL_RANGE check in
// supabase/migrations/20260731330000_teacher_competency_registry.sql.
export const declareCompetencySchema = z
  .object({
    staffId: z.string().uuid('Choose a teacher'),
    subjectId: z.string().uuid('Choose a subject'),
    minClassOrdinal: z.coerce.number({ message: 'Choose the first class' }).int(),
    maxClassOrdinal: z.coerce.number({ message: 'Choose the last class' }).int(),
  })
  .refine((v) => v.minClassOrdinal <= v.maxClassOrdinal, {
    message: 'The starting class must be at or before the ending class',
    path: ['maxClassOrdinal'],
  });
export type DeclareCompetencyInput = z.infer<typeof declareCompetencySchema>;

export const verifyCompetencySchema = z.object({
  staffId: z.string().uuid(),
  subjectId: z.string().uuid(),
  documentPath: z.string().max(500).optional(),
});
export type VerifyCompetencyInput = z.infer<typeof verifyCompetencySchema>;

export const suggestSubstitutesSchema = z.object({
  subjectId: z.string().uuid('Choose a subject'),
  classLevelId: z.string().uuid('Choose a class'),
});
export type SuggestSubstitutesInput = z.infer<typeof suggestSubstitutesSchema>;

// Mirrors clone_academic_structure()'s own SAME_SESSION check in
// supabase/migrations/20260731340000_academic_structure_rollover.sql.
export const cloneAcademicStructureSchema = z
  .object({
    campusId: z.string({ required_error: 'Choose a campus' }).uuid('Choose a campus'),
    fromSessionId: z.string({ required_error: 'Choose the source session' }).uuid('Choose the source session'),
    toSessionId: z.string({ required_error: 'Choose the target session' }).uuid('Choose the target session'),
  })
  .refine((v) => v.fromSessionId !== v.toSessionId, {
    message: 'The source and target sessions must be different',
    path: ['toSessionId'],
  });
export type CloneAcademicStructureInput = z.infer<typeof cloneAcademicStructureSchema>;

// Mirrors set_attendance_policy()'s own checks in
// supabase/migrations/20260731480000_attendance_policy.sql.
export const ATTENDANCE_MODES = ['daily', 'period'] as const;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const setAttendancePolicySchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  mode: z.enum(ATTENDANCE_MODES),
  startTime: z.string().regex(TIME_REGEX, 'Use HH:MM, e.g. 08:00'),
  lateThresholdMinutes: z.coerce.number().int().min(0, 'Cannot be negative'),
  halfDayCutoffTime: z.string().regex(TIME_REGEX, 'Use HH:MM, e.g. 12:30').optional().or(z.literal('')),
  lockWindowHours: z.coerce.number().int().positive('Must be at least 1 hour'),
  minAttendancePct: z.coerce.number().min(0).max(100).optional(),
});
export type SetAttendancePolicyInput = z.infer<typeof setAttendancePolicySchema>;

// Mirrors create_bell_template()'s own signature in
// supabase/migrations/20260731580000_bell_template.sql. period_no
// numbering and overlap checks are the DB's job — this schema only
// catches empty fields and a backwards start/end pair before the RPC.
export const BELL_SHIFTS = ['MORNING', 'AFTERNOON'] as const;
export const BELL_SEGMENT_KINDS = ['TEACHING', 'BREAK', 'ASSEMBLY', 'PRAYER'] as const;

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export const bellSegmentSchema = z
  .object({
    kind: z.enum(BELL_SEGMENT_KINDS),
    startTime: z.string().min(1, 'Required'),
    endTime: z.string().min(1, 'Required'),
  })
  .refine((v) => v.endTime > v.startTime, { message: 'End time must be after start time', path: ['endTime'] })
  .refine((v) => minutesOf(v.endTime) - minutesOf(v.startTime) <= 180, { message: 'A period or break cannot be longer than 3 hours', path: ['endTime'] });

export const createBellTemplateSchema = z.object({
  shift: z.enum(BELL_SHIFTS),
  code: z.string().min(1, 'Required').max(50),
  name: z.string().min(1, 'Required').max(200),
  segments: z.array(bellSegmentSchema).min(1, 'At least one segment'),
  isDefault: z.boolean().optional(),
});
export type CreateBellTemplateInput = z.infer<typeof createBellTemplateSchema>;

export const setWorkingDaysSchema = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1, 'Pick at least one day.'),
});
export type SetWorkingDaysInput = z.infer<typeof setWorkingDaysSchema>;

// Mirrors create_bell_calendar_rule()'s own signature in
// supabase/migrations/20260731590000_bell_calendar_rule.sql. This form
// only ever creates weekday rules (dateFrom/dateTo are FR-F03's own,
// Ramadan-override, scope) — weekday is required here even though the DB
// function itself allows a date-range-only rule instead.
export const createBellCalendarRuleSchema = z.object({
  shift: z.enum(BELL_SHIFTS),
  bellTemplateId: z.string().uuid('Choose a template'),
  weekday: z.coerce.number().int().min(0).max(6),
  precedence: z.coerce.number().int().min(0).max(1000).default(50),
  note: z.string().max(500).optional(),
});
export type CreateBellCalendarRuleInput = z.infer<typeof createBellCalendarRuleSchema>;

// FR-F03: the date-range half of the same DB function. Separate schema
// rather than making weekday optional on the one above, because the two
// forms are genuinely different shapes — a weekday rule has no dates and
// a Ramadan override has no required weekday — and merging them would
// make every field on both conditionally required.
//
// weekday IS accepted here, and optional: a rule carrying both is the
// "Ramadan Friday" case, shorter still than an ordinary Ramadan day.
const bellRuleDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const optionalBellRuleDate = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  bellRuleDate.optional(),
);

export const createDateRangeBellRuleSchema = z
  .object({
    shift: z.enum(BELL_SHIFTS),
    bellTemplateId: z.string().uuid('Choose a timing'),
    weekday: z.preprocess(
      (v) => (v === '' || v === null || v === undefined || v === 'ANY' ? undefined : v),
      z.coerce.number().int().min(0).max(6).optional(),
    ),
    dateFrom: bellRuleDate,
    dateTo: optionalBellRuleDate,
    // Above FR-F02's weekday rules (50), matching the DB function's own
    // default for a date-range rule.
    precedence: z.coerce.number().int().min(0).max(1000).default(100),
    note: z.string().max(500).optional(),
  })
  .refine((v) => !v.dateTo || v.dateTo >= v.dateFrom, { message: 'End date must not precede the start date', path: ['dateTo'] });
export type CreateDateRangeBellRuleInput = z.infer<typeof createDateRangeBellRuleSchema>;

// The moon-sighting correction: the only fields a Principal ever edits
// on an already-activated Ramadan rule.
export const updateBellRuleDatesSchema = z
  .object({ dateFrom: bellRuleDate, dateTo: optionalBellRuleDate })
  .refine((v) => !v.dateTo || v.dateTo >= v.dateFrom, { message: 'End date must not precede the start date', path: ['dateTo'] });
export type UpdateBellRuleDatesInput = z.infer<typeof updateBellRuleDatesSchema>;

// Mirrors create_timetable_version()'s own signature in
// supabase/migrations/20260731600000_timetable_draft_slot_assignment.sql.
export const createTimetableVersionSchema = z.object({
  shift: z.enum(BELL_SHIFTS),
  name: z.string().min(1, 'Required').max(200),
});
export type CreateTimetableVersionInput = z.infer<typeof createTimetableVersionSchema>;

// Mirrors upsert_timetable_slot()'s own signature. staffId/roomId stay
// optional blank strings from the <select> reach here as '' — preprocess
// blank to undefined the same way createHomeworkSchema treats a blank
// optional number, so an intentionally-cleared assignment isn't coerced
// into a validation error.
const optionalUuid = z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.string().uuid().optional());

export const upsertTimetableSlotSchema = z.object({
  weekday: z.coerce.number().int().min(0).max(6),
  periodNo: z.coerce.number().int().positive(),
  subjectId: z.string().uuid('Choose a subject'),
  staffId: optionalUuid,
  roomId: optionalUuid,
  // FR-D03: only sent on a retry after a TEACH_SCOPE_VIOLATION.
  overrideReason: z.string().max(500).optional(),
  // FR-F07: set together, only when building/joining an elective parallel
  // block — see createTimetableParallelGroupSchema for the group itself.
  electiveBucket: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().int().optional()),
  parallelGroupId: optionalUuid,
});
export type UpsertTimetableSlotInput = z.infer<typeof upsertTimetableSlotSchema>;

// Mirrors create_timetable_parallel_group()'s own signature.
export const createTimetableParallelGroupSchema = z.object({
  weekday: z.coerce.number().int().min(0).max(6),
  periodNo: z.coerce.number().int().positive(),
  electiveBucket: z.coerce.number().int(),
});
export type CreateTimetableParallelGroupInput = z.infer<typeof createTimetableParallelGroupSchema>;

// Mirrors create_staff_teachable_subject()'s own signature in
// supabase/migrations/20260731620000_teachable_subject_grade_matrix.sql.
// classLevelFrom/To are class_level FKs, not raw grade numbers — see that
// migration's own header for why (no numeric "grade" column exists;
// class_level.ordinal isn't 1:1 with human grade numbers once
// nursery/KG are counted).
export const createTeachableSubjectSchema = z.object({
  staffId: z.string().uuid('Choose a teacher'),
  subjectId: z.string().uuid('Choose a subject'),
  classLevelFromId: z.string().uuid('Choose a starting class'),
  classLevelToId: z.string().uuid('Choose an ending class'),
  streamId: optionalUuid,
});
export type CreateTeachableSubjectInput = z.infer<typeof createTeachableSubjectSchema>;

// Mirrors create_substitution()'s own signature in
// supabase/migrations/20260731630000_substitute_teacher_assignment.sql.
export const SUBSTITUTION_REASONS = ['leave', 'official_duty', 'suspension', 'other'] as const;

export const assignSubstitutionSchema = z.object({
  slotId: z.string().uuid(),
  subDate: z.string().min(1, 'Required'),
  substituteStaffId: z.string().uuid('Choose a substitute'),
  reason: z.enum(SUBSTITUTION_REASONS),
});
export type AssignSubstitutionInput = z.infer<typeof assignSubstitutionSchema>;

// Mirrors publish_timetable()'s own signature in
// supabase/migrations/20260731640000_timetable_publish_and_version_lifecycle.sql.
export const publishTimetableSchema = z.object({
  effectiveFrom: z.string().min(1, 'Required'),
  overrideReason: z.string().max(500).optional(),
});
export type PublishTimetableInput = z.infer<typeof publishTimetableSchema>;

// Mirrors set_attendance_status_weight()'s own signature in
// supabase/migrations/20260731730000_attendance_status_weight.sql.
export const setAttendanceStatusWeightSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  status: z.enum(STUDENT_ATTENDANCE_STATUSES),
  weight: z.coerce.number().min(0, 'Weight must be between 0 and 1').max(1, 'Weight must be between 0 and 1'),
});
export type SetAttendanceStatusWeightInput = z.infer<typeof setAttendanceStatusWeightSchema>;

// FR-F15: mirrors public.timetable_export_layout.
export const TIMETABLE_EXPORT_LAYOUTS = ['section', 'teacher', 'master'] as const;
export type TimetableExportLayout = (typeof TIMETABLE_EXPORT_LAYOUTS)[number];

export const requestTimetableExportSchema = z.object({
  versionId: z.string().uuid('Choose a timetable version'),
  layout: z.enum(TIMETABLE_EXPORT_LAYOUTS),
  staffId: z.union([z.string().uuid(), z.literal('')]).optional(),
});
export type RequestTimetableExportInput = z.infer<typeof requestTimetableExportSchema>;

// FR-H08: syllabus units and topics.
export const syllabusUnitSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200),
  titleUr: z.string().trim().max(200).optional(),
  plannedPeriods: z.number({ message: 'Enter the planned periods' }).int('Whole periods only').min(0).max(500),
  targetMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Choose a month').optional().or(z.literal('')),
});
export type SyllabusUnitInput = z.infer<typeof syllabusUnitSchema>;
export const syllabusTopicSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(200),
  titleUr: z.string().trim().max(200).optional(),
  plannedPeriods: z.number({ message: 'Enter the planned periods' }).int('Whole periods only').min(0).max(100),
});
export type SyllabusTopicInput = z.infer<typeof syllabusTopicSchema>;
export const timetableRulesSchema = z.object({
  campusId: tuuid,
  maxPerDay: z.coerce.number().int('Use a whole number').min(1, 'At least 1').max(12, 'At most 12'),
  maxConsecutive: z.coerce.number().int('Use a whole number').min(1, 'At least 1').max(12, 'At most 12'),
  flagIsolated: z.enum(['yes', 'no']),
});

export const stageNameSchema = z.object({ name: z.string().trim().min(1, 'Give the stage a name.').max(60, 'Use at most 60 characters.') });
export type StageNameInput = z.infer<typeof stageNameSchema>;

export const stageSubjectsSchema = z.object({
  items: z
    .array(
      z.object({
        subjectId: z.string().uuid(),
        weeklyPeriods: z.number({ invalid_type_error: 'Enter a number' }).int().min(1, 'At least 1').max(12, 'At most 12'),
        electiveBucket: z.number().int().min(1).max(9).nullable(),
      }),
    )
    .refine((items) => new Set(items.map((i) => i.subjectId)).size === items.length, 'A subject is listed twice.'),
});
export type StageSubjectsInput = z.infer<typeof stageSubjectsSchema>;
