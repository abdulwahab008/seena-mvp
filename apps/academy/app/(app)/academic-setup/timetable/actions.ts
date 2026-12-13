'use server';

import { revalidatePath } from 'next/cache';
import {
  createTimetableVersionSchema,
  upsertTimetableSlotSchema,
  publishTimetableSchema,
  createTimetableParallelGroupSchema,
} from '@/lib/validation/academic-setup';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

export type ActionState = { error: string | null };

function mapError(message: string): string {
  if (message.startsWith('TEACHER_CLASH')) return `This teacher already has a clash — ${message.replace('TEACHER_CLASH: ', '')}.`;
  if (message.startsWith('ROOM_CLASH')) return `This room is already booked — ${message.replace('ROOM_CLASH: ', '')}.`;
  if (message.includes('TEACH_SCOPE_VIOLATION')) return 'TEACH_SCOPE_VIOLATION';
  if (message.includes('SUBJECT_NOT_OFFERED')) return 'This subject is not in this class\'s Subjects & Periods.';
  if (message.includes('VERSION_IMMUTABLE')) return 'This timetable is published. Click Make changes to edit a copy.';
  if (message.startsWith('QUOTA_SHORTFALL')) return message;
  if (message.includes('VERSION_NOT_DRAFT')) return 'This version has already been published.';
  if (message.includes('VERSION_RANGE_OVERLAP')) return 'Another published timetable already starts on or after this date.';
  if (message.includes('VERSION_NOT_FOUND')) return 'Timetable version not found.';
  if (message.includes('SECTION_NOT_FOUND')) return 'Section not found.';
  if (message.includes('SESSION_NOT_FOUND')) return 'Session not found.';
  if (message.includes('CAMPUS_NOT_FOUND')) return 'Campus not found.';
  if (message.includes('SECTION_CLASH')) return 'Students split into groups in this period. Clear it first to put one subject here.';
  if (message.includes('PARALLEL_BLOCK_REQUIRES_BUCKET')) return 'Choose the group number.';
  if (message.includes('PARALLEL_BLOCK_PERIOD_MISMATCH')) return 'This group lesson belongs to a different period.';
  if (message.includes('PARALLEL_BLOCK_BUCKET_MISMATCH')) return 'This subject is in a different group from the other subjects in this period.';
  if (message.includes('SUBJECT_NOT_IN_BUCKET')) return 'This subject is not in that group in Subjects & Periods.';
  if (message.includes('PARALLEL_GROUP_NOT_FOUND')) return 'That group lesson is no longer there. Refresh the page.';
  if (message.includes('GROUP_LESSON_MOVE')) return 'Lessons where students split into groups can not be moved. Clear them and add them again.';
  if (message.includes('LESSON_NOT_FOUND')) return 'That lesson is no longer there. Refresh the page.';
  if (message.startsWith('TIMETABLE_HAS_CLASHES')) return `Fix these clashes before publishing: ${message.replace('TIMETABLE_HAS_CLASHES: ', '')}.`;
  if (message.includes('SECTION_SHIFT_MISMATCH')) return "This class is in the other shift. Open that shift's timetable to change it.";
  if (message.includes('FORBIDDEN')) return 'You do not have permission to do that.';
  return unexpected(message, 'academic-setup/timetable', 'Something went wrong.');
}

export async function createTimetableVersion(
  campusId: string,
  sessionId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = createTimetableVersionSchema.safeParse({
    shift: formData.get('shift'),
    name: formData.get('name'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('create_timetable_version', {
    p_campus_id: campusId,
    p_session_id: sessionId,
    p_shift: parsed.data.shift,
    p_name: parsed.data.name,
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/academic-setup/timetable');
  return { error: null };
}

export type PrefillResult = { staffId: string | null; roomId: string | null } | null;

export async function getSlotPrefill(sectionId: string, subjectId: string): Promise<PrefillResult> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('prefill_slot_defaults', { p_section_id: sectionId, p_subject_id: subjectId }).single();
  if (error || !data) return null;
  return { staffId: data.staff_id, roomId: data.room_id };
}

export async function upsertTimetableSlot(
  versionId: string,
  sectionId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = upsertTimetableSlotSchema.safeParse({
    weekday: formData.get('weekday'),
    periodNo: formData.get('periodNo'),
    subjectId: formData.get('subjectId'),
    staffId: formData.get('staffId') || undefined,
    roomId: formData.get('roomId') || undefined,
    overrideReason: formData.get('overrideReason') || undefined,
    electiveBucket: formData.get('electiveBucket') || undefined,
    parallelGroupId: formData.get('parallelGroupId') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('upsert_timetable_slot', {
    p_version_id: versionId,
    p_section_id: sectionId,
    p_weekday: parsed.data.weekday,
    p_period_no: parsed.data.periodNo,
    p_subject_id: parsed.data.subjectId,
    p_staff_id: parsed.data.staffId,
    p_room_id: parsed.data.roomId,
    p_elective_bucket: parsed.data.electiveBucket,
    p_parallel_group_id: parsed.data.parallelGroupId,
    p_override_reason: parsed.data.overrideReason,
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/academic-setup/timetable');
  return { error: null };
}

export type CreateParallelGroupState = { error: string | null; groupId: string | null };

// FR-F07: the first tap of building an elective block — creates the
// group's own header row (weekday/period/bucket), which every member
// subject then joins via upsert_timetable_slot's own parallel_group_id.
export async function createParallelGroup(
  versionId: string,
  sectionId: string,
  weekday: number,
  periodNo: number,
  electiveBucket: number,
): Promise<CreateParallelGroupState> {
  const parsed = createTimetableParallelGroupSchema.safeParse({ weekday, periodNo, electiveBucket });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error), groupId: null };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('create_timetable_parallel_group', {
    p_version_id: versionId,
    p_section_id: sectionId,
    p_weekday: parsed.data.weekday,
    p_period_no: parsed.data.periodNo,
    p_elective_bucket: parsed.data.electiveBucket,
  });
  if (error) return { error: mapError(error.message), groupId: null };

  return { error: null, groupId: data };
}

// FR-F09: publish_timetable() itself computes the shortfall/warning
// report and enforces the override-reason length — this action only
// shapes the client-facing error, returning the raw QUOTA_SHORTFALL
// message so the client can show it and offer the override field.
export async function publishTimetable(versionId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = publishTimetableSchema.safeParse({
    effectiveFrom: formData.get('effectiveFrom'),
    overrideReason: formData.get('overrideReason') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('publish_timetable', {
    p_version_id: versionId,
    p_effective_from: parsed.data.effectiveFrom,
    p_override_reason: parsed.data.overrideReason,
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/academic-setup/timetable');
  return { error: null };
}

export type CloneVersionState = { error: string | null; newVersionId: string | null };

// FR-F10: clone_timetable_version() copies every slot from a Published
// (or any) version into a fresh Draft — the starting point for a revision.
export async function cloneTimetableVersion(versionId: string): Promise<CloneVersionState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('clone_timetable_version', { p_version_id: versionId });
  if (error) return { error: mapError(error.message), newVersionId: null };

  revalidatePath('/academic-setup/timetable');
  return { error: null, newVersionId: data };
}

export async function clearTimetableSlot(
  versionId: string,
  sectionId: string,
  weekday: number,
  periodNo: number,
  _prev: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('clear_timetable_slot', {
    p_version_id: versionId,
    p_section_id: sectionId,
    p_weekday: weekday,
    p_period_no: periodNo,
  });
  if (error) return { error: mapError(error.message) };

  revalidatePath('/academic-setup/timetable');
  return { error: null };
}

/** Moves a lesson to another period of the same class; onto another lesson, the two swap. */
export async function moveTimetableLesson(
  versionId: string,
  sectionId: string,
  from: { weekday: number; periodNo: number },
  to: { weekday: number; periodNo: number },
): Promise<{ error: string | null; swapped?: boolean }> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('move_timetable_lesson', {
    p_version_id: versionId,
    p_section_id: sectionId,
    p_from_weekday: from.weekday,
    p_from_period: from.periodNo,
    p_to_weekday: to.weekday,
    p_to_period: to.periodNo,
  });
  if (error) return { error: mapError(error.message) };
  revalidatePath('/academic-setup/timetable');
  return { error: null, swapped: data === true };
}

export async function deleteTimetableDraft(versionId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_timetable_draft', { p_version_id: versionId });
  if (error) return { error: mapError(error.message) };
  revalidatePath('/academic-setup/timetable');
  return { error: null };
}
