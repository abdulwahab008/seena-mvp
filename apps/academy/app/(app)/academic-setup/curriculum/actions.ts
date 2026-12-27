'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { saveSubject } from '../subjects/actions';
import { NATIONAL_STAGES, nationalStageOf, subjectKey } from '@/lib/subject-templates';
import { stageNameSchema, stageSubjectsSchema, type StageSubjectsInput } from '@/lib/validation/academic-setup';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

export type UpsertClassSubjectState = { error: string | null };

// Map a subject onto a class (optionally within a stream) with its weekly period count.
function classSubjectError(message: string): string {
  if (message.includes('WEEKLY_PERIODS_REQUIRED')) return 'Weekly periods must be at least 1.';
  if (message.includes('WEEKLY_PERIODS_OUT_OF_RANGE')) return 'Weekly periods cannot exceed 12.';
  if (message.includes('ELECTIVE_BUCKET_REQUIRED')) return 'Elective subjects need a group number.';
  if (message.includes('FORBIDDEN')) return 'You do not have permission to edit the curriculum for this campus.';
  if (message.includes('SESSION_NOT_FOUND')) return 'This session could not be found.';
  if (message.includes('CLASS_LEVEL_NOT_FOUND')) return 'This class could not be found.';
  if (message.includes('SUBJECT_NOT_FOUND')) return 'This subject could not be found.';
  if (message.includes('STREAM_NOT_FOUND')) return 'This stream could not be found.';
  return unexpected(message, 'academic-setup/curriculum', 'Could not save the subject mapping.');
}

export async function upsertClassSubject(_prev: UpsertClassSubjectState, formData: FormData): Promise<UpsertClassSubjectState> {
  const campusId = formData.get('campusId');
  const sessionId = formData.get('sessionId');
  const classLevelId = formData.get('classLevelId');
  const subjectId = formData.get('subjectId');
  const weeklyPeriods = Number(formData.get('weeklyPeriods'));
  const isCompulsory = formData.get('isCompulsory') === 'on';
  const electiveBucket = formData.get('electiveBucket');
  const choosen = formData.get('chooseN');

  if (
    typeof campusId !== 'string' ||
    typeof sessionId !== 'string' ||
    typeof classLevelId !== 'string' ||
    typeof subjectId !== 'string' ||
    !Number.isFinite(weeklyPeriods)
  ) {
    return { error: 'Fill in every field.' };
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('upsert_class_subject', {
    p_campus_id: campusId,
    p_session_id: sessionId,
    p_class_level_id: classLevelId,
    p_subject_id: subjectId,
    p_weekly_periods: weeklyPeriods,
    p_is_compulsory: isCompulsory,
    p_elective_bucket: electiveBucket ? Number(electiveBucket) : undefined,
    p_choose_n: choosen ? Number(choosen) : undefined,
  });

  if (error) return { error: classSubjectError(error.message) };

  revalidatePath('/academic-setup/curriculum');
  return { error: null };
}

export async function deleteClassSubject(id: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_class_subject', { p_id: id });

  if (error) {
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to remove subjects from the curriculum.' };
    }
    if (error.message.includes('CLASS_SUBJECT_NOT_FOUND')) return { error: 'This subject was already removed. Refresh the page.' };
    return { error: 'Could not remove the subject. Try again.' };
  }

  revalidatePath('/academic-setup/curriculum');
  return { error: null };
}

export type CopyMapState = { error: string | null; result: { created: number; skipped: number } | null };

export async function copyClassSubjectMap(
  fromClassLevelId: string,
  toClassLevelId: string,
  sessionId: string,
  campusId: string,
): Promise<CopyMapState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('copy_class_subject_map', {
    p_from_class_level_id: fromClassLevelId,
    p_to_class_level_id: toClassLevelId,
    p_session_id: sessionId,
    p_campus_id: campusId,
  });

  if (error) return { error: 'Could not copy the curriculum map.', result: null };

  revalidatePath('/academic-setup/curriculum');
  return { error: null, result: data as { created: number; skipped: number } };
}

// Copy a class's full curriculum across multiple target classes at once (e.g. Class 1 -> Classes 2, 3, 4, 5)
export async function copyCurriculumToMultipleClasses(
  fromClassLevelId: string,
  toClassLevelIds: string[],
  sessionId: string,
  campusId: string,
): Promise<{ error: string | null; created: number; skipped: number }> {
  if (!toClassLevelIds.length) {
    return { error: 'Select at least one destination class.', created: 0, skipped: 0 };
  }

  const supabase = await supabaseServer();
  let totalCreated = 0;
  let totalSkipped = 0;

  for (const toId of toClassLevelIds) {
    const { data, error } = await supabase.rpc('copy_class_subject_map', {
      p_from_class_level_id: fromClassLevelId,
      p_to_class_level_id: toId,
      p_session_id: sessionId,
      p_campus_id: campusId,
    });

    if (error) {
      return { error: 'Could not copy curriculum to all selected classes.', created: totalCreated, skipped: totalSkipped };
    }

    const res = data as { created: number; skipped: number };
    totalCreated += res?.created ?? 0;
    totalSkipped += res?.skipped ?? 0;
  }

  revalidatePath('/academic-setup/curriculum');
  return { error: null, created: totalCreated, skipped: totalSkipped };
}

// Bulk assign a subject to multiple classes in one click (e.g. English, 6 periods, to Classes 1-5)
export async function assignSubjectToMultipleClasses({
  campusId,
  sessionId,
  classLevelIds,
  subjectId,
  weeklyPeriods,
  isCompulsory,
  electiveBucket,
}: {
  campusId: string;
  sessionId: string;
  classLevelIds: string[];
  subjectId: string;
  weeklyPeriods: number;
  isCompulsory: boolean;
  electiveBucket?: number;
}): Promise<{ error: string | null; count?: number }> {
  if (!classLevelIds.length) {
    return { error: 'Select at least one class.' };
  }

  const supabase = await supabaseServer();
  let assignedCount = 0;

  for (const classId of classLevelIds) {
    const { error } = await supabase.rpc('upsert_class_subject', {
      p_campus_id: campusId,
      p_session_id: sessionId,
      p_class_level_id: classId,
      p_subject_id: subjectId,
      p_weekly_periods: weeklyPeriods,
      p_is_compulsory: isCompulsory,
      p_elective_bucket: electiveBucket,
    });

    if (error) {
      return { error: classSubjectError(error.message) };
    }
    assignedCount++;
  }

  revalidatePath('/academic-setup/curriculum');
  return { error: null, count: assignedCount };
}

const periodsTableSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  streamId: z.string().uuid().nullable().default(null),
  cells: z.array(
    z.object({
      classLevelId: z.string().uuid(),
      subjectId: z.string().uuid(),
      existingId: z.string().uuid().nullable(),
      weeklyPeriods: z.number().int().min(0, 'Periods cannot be negative').max(12, 'At most 12 periods a week'),
      electiveBucket: z.number().int().min(1).max(9).nullable(),
    }),
  ),
});

// The Subjects & Periods table saves only the cells that changed: a number writes the class's
// stream-less mapping, required or in its elective group, and 0 or blank removes it. Whatever else a
// mapping already has (marks, how many of a group a student picks) is kept.
export async function saveWeeklyPeriods(input: z.input<typeof periodsTableSchema>): Promise<{ error: string | null }> {
  const parsed = periodsTableSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the numbers.', ...withFieldErrors(parsed.error) };
  const { campusId, sessionId, streamId, cells } = parsed.data;
  const supabase = await supabaseServer();
  const ids = cells.flatMap((c) => (c.existingId ? [c.existingId] : []));
  const { data: existing } = ids.length
    ? await supabase.from('class_subject').select('id, choose_n, max_marks').in('id', ids)
    : { data: [] };
  const { data: groupPicks } = await supabase
    .from('class_subject')
    .select('class_level_id, elective_bucket, choose_n')
    .eq('campus_id', campusId)
    .eq('session_id', sessionId)
    .filter('stream_id', streamId ? 'eq' : 'is', streamId)
    .not('elective_bucket', 'is', null);
  for (const c of cells) {
    if (c.weeklyPeriods === 0) {
      if (!c.existingId) continue;
      const removed = await deleteClassSubject(c.existingId);
      if (removed.error) return removed;
      continue;
    }
    const { error } = await supabase.rpc('upsert_class_subject', {
      p_campus_id: campusId,
      p_session_id: sessionId,
      p_class_level_id: c.classLevelId,
      p_subject_id: c.subjectId,
      p_weekly_periods: c.weeklyPeriods,
      p_stream_id: streamId ?? undefined,
      p_is_compulsory: c.electiveBucket === null,
      p_elective_bucket: c.electiveBucket ?? undefined,
      p_choose_n:
        c.electiveBucket === null
          ? undefined
          : (existing?.find((e) => e.id === c.existingId)?.choose_n ??
            groupPicks?.find((g) => g.class_level_id === c.classLevelId && g.elective_bucket === c.electiveBucket)?.choose_n ??
            1),
      p_max_marks: existing?.find((e) => e.id === c.existingId)?.max_marks ?? undefined,
    });
    if (error) {
      if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to edit the curriculum for this campus.' };
      return { error: 'Could not save every class. Try again.' };
    }
  }
  revalidatePath('/academic-setup/curriculum');
  revalidatePath('/academic-setup/timetable');
  return { error: null };
}

function codeFor(name: string, taken: Set<string>) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'SUBJ';
  const pad = base.length < 2 ? `${base}X` : base;
  let code = pad;
  for (let n = 2; taken.has(code); n++) code = `${pad}${n}`;
  taken.add(code);
  return code;
}

export async function addSubjects(names: string[]): Promise<{ error: string | null }> {
  const wanted = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  if (wanted.length === 0) return { error: 'Type a subject name.' };
  if (wanted.some((n) => n.length > 100)) return { error: 'A subject name can be at most 100 characters.' };
  const supabase = await supabaseServer();
  const { data: existing } = await supabase.from('subject').select('code, name_en');
  const haveName = new Set((existing ?? []).map((s) => s.name_en.toLowerCase()));
  const taken = new Set((existing ?? []).map((s) => s.code));
  for (const name of wanted) {
    if (haveName.has(name.toLowerCase())) continue;
    const r = await saveSubject({ code: codeFor(name, taken), name_en: name, subject_type: 'CORE', is_examinable: true });
    if (r.error) return r;
  }
  revalidatePath('/academic-setup/curriculum');
  return { error: null };
}

function stageError(message: string): string {
  if (message.includes('STAGE_NAME_TAKEN')) return 'You already have a stage with this name.';
  if (message.includes('NAME_INVALID')) return 'Give the stage a name of up to 60 characters.';
  if (message.includes('STAGE_NOT_FOUND')) return 'That stage no longer exists. Refresh the page.';
  if (message.includes('CLASS_NOT_FOUND')) return 'That class no longer exists. Refresh the page.';
  if (message.includes('SUBJECT_NOT_FOUND')) return 'One of these subjects no longer exists. Refresh the page.';
  if (message.includes('SUBJECT_REPEATED')) return 'A subject is listed twice.';
  if (message.includes('PERIODS_INVALID')) return 'Periods a week must be between 1 and 12.';
  if (message.includes('FORBIDDEN')) return 'Only the owner or principal can change stages.';
  return unexpected(message, 'academic-setup/curriculum', 'Could not save. Try again.');
}

const done = (error: { message: string } | null) => {
  if (error) return { error: stageError(error.message) };
  revalidatePath('/academic-setup/curriculum');
  return { error: null };
};

export async function saveStage(id: string | null, name: string): Promise<{ error: string | null }> {
  const parsed = stageNameSchema.safeParse({ name });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid name.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('save_curriculum_stage', { p_id: id ?? undefined, p_name: parsed.data.name });
  return done(error);
}

export async function deleteStage(id: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  return done((await supabase.rpc('delete_curriculum_stage', { p_id: id })).error);
}

export async function setClassStage(classLevelId: string, stageId: string | null): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  return done((await supabase.rpc('set_class_level_stage', { p_class_level_id: classLevelId, p_stage_id: stageId ?? undefined })).error);
}

export async function setStageSubjects(stageId: string, input: StageSubjectsInput): Promise<{ error: string | null }> {
  const parsed = stageSubjectsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const items = parsed.data.items.map((i) => ({ subject_id: i.subjectId, weekly_periods: i.weeklyPeriods, elective_bucket: i.electiveBucket }));
  return done((await supabase.rpc('set_curriculum_stage_subjects', { p_stage_id: stageId, p_items: items })).error);
}

// Creates the national scheme's stages for the classes the school has, reusing its own subjects where the
// names match and adding the rest. Not one transaction: a failure part-way leaves stages the school can edit.
export async function startFromNationalScheme(): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { data: existing } = await supabase.from('curriculum_stage').select('id').limit(1);
  if (existing?.length) return { error: 'You already have stages. Edit them below.' };
  const { data: classes } = await supabase.from('class_level').select('id, code, name_en, board_stage').eq('is_active', true);
  const used = NATIONAL_STAGES.map((stage) => ({ stage, classes: (classes ?? []).filter((c) => nationalStageOf(c) === stage) })).filter((x) => x.classes.length);
  if (!used.length) return { error: 'None of your classes match the national scheme. Add your own stage instead.' };

  const { data: before } = await supabase.from('subject').select('name_en').eq('is_active', true);
  const have = new Set((before ?? []).map((s) => subjectKey(s.name_en)));
  const missing = [...new Set(used.flatMap((x) => Object.keys(x.stage.subjects)))].filter((n) => !have.has(subjectKey(n)));
  if (missing.length) {
    const added = await addSubjects(missing);
    if (added.error) return added;
  }
  const { data: subjects } = await supabase.from('subject').select('id, name_en').eq('is_active', true);
  const idOf = new Map((subjects ?? []).map((s) => [subjectKey(s.name_en), s.id]));

  for (const { stage, classes: stageClasses } of used) {
    const { data: stageId, error } = await supabase.rpc('save_curriculum_stage', { p_id: undefined, p_name: stage.name });
    if (error || !stageId) return { error: stageError(error?.message ?? '') };
    for (const c of stageClasses) {
      const r = await supabase.rpc('set_class_level_stage', { p_class_level_id: c.id, p_stage_id: stageId });
      if (r.error) return { error: stageError(r.error.message) };
    }
    const items = Object.entries(stage.subjects).flatMap(([name, weekly_periods]) => {
      const subject_id = idOf.get(subjectKey(name));
      return subject_id ? [{ subject_id, weekly_periods }] : [];
    });
    const r = await supabase.rpc('set_curriculum_stage_subjects', { p_stage_id: stageId, p_items: items });
    if (r.error) return { error: stageError(r.error.message) };
  }
  revalidatePath('/academic-setup/curriculum');
  return { error: null };
}
