'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';

const CreateSectionSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  classLevelId: z.string().uuid(),
  name: z.string().min(1, 'Section name is required').max(10),
  capacity: z.coerce.number().min(1).max(200).default(40),
  medium: z.enum(['ENGLISH', 'URDU']).default('ENGLISH'),
  shift: z.enum(['MORNING', 'AFTERNOON']).default('MORNING'),
});

const CreateClassSchema = z.object({
  name: z.string().trim().min(1, 'Class name is required').max(60),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,10}$/, 'Code is 1 to 10 letters, numbers or dashes'),
  position: z.enum(['start', 'end']),
});

async function classNameTaken(supabase: Awaited<ReturnType<typeof supabaseServer>>, name: string, exceptId?: string) {
  const { data } = await supabase.from('class_level').select('id, name_en');
  return (data ?? []).some((c) => c.id !== exceptId && c.name_en.trim().toLowerCase() === name.toLowerCase());
}

// Ordinal sets promotion order, so a new class goes before the first one
// (e.g. Playgroup) or after the last one.
export async function createClassLevel(formData: FormData): Promise<{ error: string | null }> {
  const parsed = CreateClassSchema.safeParse({
    name: formData.get('name'),
    code: formData.get('code'),
    position: formData.get('position'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  if (await classNameTaken(supabase, parsed.data.name)) return { error: `A class named "${parsed.data.name}" already exists.` };
  const { data: edge } = await supabase
    .from('class_level')
    .select('ordinal')
    .order('ordinal', { ascending: parsed.data.position === 'start' })
    .limit(1)
    .maybeSingle();
  const ordinal = edge ? edge.ordinal + (parsed.data.position === 'start' ? -1 : 1) : 0;

  const { error } = await supabase.rpc('create_class_level', {
    p_code: parsed.data.code,
    p_name_en: parsed.data.name,
    p_name_ur: '',
    p_ordinal: ordinal,
  });
  if (error) {
    if (error.code === '23505') return { error: `A class with code "${parsed.data.code}" already exists.` };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or Principal can add classes.' };
    return { error: 'Could not add the class.' };
  }

  revalidatePath('/academic-setup/classes-sections');
  return { error: null };
}

export async function renameClassLevel(id: string, name: string): Promise<{ error: string | null }> {
  const parsed = z.object({ id: z.string().uuid(), name: z.string().trim().min(1, 'Class name is required').max(60) }).safeParse({ id, name });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  if (await classNameTaken(supabase, parsed.data.name, parsed.data.id)) return { error: `A class named "${parsed.data.name}" already exists.` };
  const { error } = await supabase.rpc('rename_class_level', { p_id: parsed.data.id, p_name_en: parsed.data.name });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or Principal can rename classes.' };
    return { error: 'Could not rename the class.' };
  }

  revalidatePath('/academic-setup/classes-sections');
  return { error: null };
}

const campusClassSchema = z.object({
  campusId: z.string().uuid(),
  id: z.string().uuid(),
  lastPeriod: z.number().int().min(1).max(15).nullable(),
  offered: z.boolean(),
});

async function saveCampusClass(input: z.input<typeof campusClassSchema>): Promise<{ error: string | null }> {
  const parsed = campusClassSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_campus_class_level', {
    p_campus_id: parsed.data.campusId,
    p_class_level_id: parsed.data.id,
    p_last_period: parsed.data.lastPeriod,
    p_is_offered: parsed.data.offered,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or this campus\'s Principal can change its classes.' };
    if (error.message.includes('CLASS_HAS_SECTIONS')) return { error: 'This class has sections here. Remove them first.' };
    return { error: 'Could not save this class.' };
  }
  revalidatePath('/academic-setup/classes-sections');
  revalidatePath('/academic-setup/timetable');
  revalidatePath('/academic-setup/curriculum');
  return { error: null };
}

/** Whether a campus teaches a class. Its "goes home after" setting is kept as it is. */
export async function setClassTaughtHere(campusId: string, id: string, lastPeriod: number | null, offered: boolean) {
  return saveCampusClass({ campusId, id, lastPeriod, offered });
}

export async function setClassLastPeriod(campusId: string, id: string, lastPeriod: number | null): Promise<{ error: string | null }> {
  const r = await saveCampusClass({ campusId, id, lastPeriod, offered: true });
  if (r.error?.startsWith('Only')) return { error: 'Only an Owner or Principal can change when a class goes home.' };
  return r;
}

const AssignTeacherSchema = z.object({
  sectionId: z.string().uuid(),
  staffId: z.string().uuid(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format'),
});

export async function createSection(formData: FormData): Promise<{ error: string | null; sectionId?: string }> {
  const parsed = CreateSectionSchema.safeParse({
    campusId: formData.get('campusId'),
    sessionId: formData.get('sessionId'),
    classLevelId: formData.get('classLevelId'),
    name: formData.get('name'),
    capacity: formData.get('capacity'),
    medium: formData.get('medium') || 'ENGLISH',
    shift: formData.get('shift') || 'MORNING',
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('create_section', {
    p_campus_id: parsed.data.campusId,
    p_session_id: parsed.data.sessionId,
    p_class_level_id: parsed.data.classLevelId,
    p_name: parsed.data.name.trim().toUpperCase(),
    p_capacity: parsed.data.capacity,
    p_medium: parsed.data.medium,
    p_shift: parsed.data.shift,
  });

  if (error) {
    if (error.message.includes('SECTION_NAME_DUPLICATE')) {
      return { error: `A section named "${parsed.data.name}" already exists for this class.` };
    }
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to create sections.' };
    }
    if (error.message.includes('CAPACITY_OUT_OF_RANGE')) return { error: 'Seat capacity must be between 1 and 200.' };
    return { error: 'Could not create the section. Try again.' };
  }

  revalidatePath('/academic-setup/classes-sections');
  revalidatePath('/admissions/walk-in');
  return { error: null, sectionId: data as string };
}

const sameSectionsSchema = z.object({
  campusId: z.string().uuid(),
  sessionId: z.string().uuid(),
  classLevelIds: z.array(z.string().uuid()).min(1, 'Choose at least one class.'),
  names: z
    .array(z.string().trim().toUpperCase().min(1).max(10, 'A section name can be at most 10 characters.'))
    .min(1, 'Type at least one section name, e.g. A, B, C.')
    .max(26, 'At most 26 sections per class.'),
  capacity: z.coerce.number().int().min(1, 'Seats must be between 1 and 200.').max(200, 'Seats must be between 1 and 200.'),
  shift: z.enum(['MORNING', 'AFTERNOON']),
});

// Gives every chosen class the same sections in one go (A, B, C ...). A class that already has one
// of those sections keeps it as it is, so running it twice changes nothing.
export async function createSameSections(
  input: z.input<typeof sameSectionsSchema>,
): Promise<{ error: string | null; created?: number; skipped?: number }> {
  const parsed = sameSectionsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(parsed.error) };
  const { campusId, sessionId, classLevelIds, capacity, shift } = parsed.data;
  const names = Array.from(new Set(parsed.data.names));

  const supabase = await supabaseServer();
  let created = 0;
  let skipped = 0;
  for (const classLevelId of classLevelIds) {
    for (const name of names) {
      const { error } = await supabase.rpc('create_section', {
        p_campus_id: campusId,
        p_session_id: sessionId,
        p_class_level_id: classLevelId,
        p_name: name,
        p_capacity: capacity,
        p_shift: shift,
      });
      if (!error) created++;
      else if (error.message.includes('SECTION_NAME_DUPLICATE')) skipped++;
      else {
        revalidatePath('/academic-setup/classes-sections');
        if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to create sections.', created, skipped };
        return { error: `Stopped after ${created} sections: could not create section ${name}. Try again.`, created, skipped };
      }
    }
  }
  revalidatePath('/academic-setup/classes-sections');
  revalidatePath('/admissions/walk-in');
  return { error: null, created, skipped };
}

export async function setSectionCapacity(sectionId: string, capacity: string): Promise<{ error: string | null }> {
  const parsed = z
    .object({ sectionId: z.string().uuid(), capacity: z.coerce.number().int('Enter a whole number').min(1, 'Seat capacity must be between 1 and 200.').max(200, 'Seat capacity must be between 1 and 200.') })
    .safeParse({ sectionId, capacity });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_section_capacity', { p_section_id: parsed.data.sectionId, p_capacity: parsed.data.capacity });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or Principal can change seat capacity.' };
    if (error.message.includes('CAPACITY_BELOW_ENROLMENT')) return { error: 'More students are already enrolled in this section than that. Move some out first.' };
    if (error.message.includes('CAPACITY_OUT_OF_RANGE')) return { error: 'Seat capacity must be between 1 and 200.' };
    return { error: 'Could not change the seat capacity.' };
  }

  revalidatePath('/academic-setup/classes-sections');
  revalidatePath('/admissions/walk-in');
  return { error: null };
}

export async function assignClassTeacher(formData: FormData): Promise<{ error: string | null; warning?: string | null }> {
  const parsed = AssignTeacherSchema.safeParse({
    sectionId: formData.get('sectionId'),
    staffId: formData.get('staffId'),
    effectiveFrom: formData.get('effectiveFrom'),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('assign_class_teacher', {
    p_section_id: parsed.data.sectionId,
    p_staff_id: parsed.data.staffId,
    p_effective_from: parsed.data.effectiveFrom,
  });

  if (error) {
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to assign class teachers.' };
    }
    if (error.message.includes('STAFF_NOT_FOUND')) return { error: 'That teacher was not found at this school.' };
    if (error.message.includes('SECTION_NOT_FOUND')) return { error: 'That section no longer exists.' };
    return { error: 'Could not assign the class teacher. Try again.' };
  }

  revalidatePath('/academic-setup/classes-sections');
  // assign_class_teacher returns { id, warning }, warning 'DUAL_CLASS_TEACHER' or null.
  const result = data as { id?: string; warning?: string | null } | null;
  return { error: null, warning: result?.warning ?? null };
}

export async function autoPlaceStudents(classLevelId: string, sessionId: string, studentIds: string[]): Promise<{ error: string | null; message?: string }> {
  const p = z.object({ classLevelId: z.string().uuid('Choose a class'), sessionId: z.string().uuid(), studentIds: z.array(z.string().uuid()).min(1, 'Tick at least one student').max(200) }).safeParse({ classLevelId, sessionId, studentIds });
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_auto_balance_sections', { p_class_level_id: p.data.classLevelId, p_session_id: p.data.sessionId, p_student_ids: p.data.studentIds });
  if (error) {
    if (error.message.includes('NO_SECTIONS_FOR_CLASS')) return { error: 'That class has no active section in this session. Add a section first.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the Principal or Owner can place students.' };
    if (error.message.includes('SECTION_FULL') || error.message.includes('CAPACITY')) return { error: 'Every section of that class is full.' };
    return { error: 'Could not place the students. Please try again.' };
  }
  revalidatePath('/academic-setup/classes-sections');
  const placed = (data as { placed?: number } | null)?.placed ?? p.data.studentIds.length;
  return { error: null, message: `Placed ${placed} student${placed === 1 ? '' : 's'} in the emptiest sections.` };
}

export async function renameSection(sectionId: string, name: string): Promise<{ error: string | null }> {
  const parsed = z.object({ sectionId: z.string().uuid(), name: z.string().trim().min(1, 'Type a section name.').max(10, 'A section name can be at most 10 characters.') }).safeParse({ sectionId, name });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the name.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('rename_section', { p_section_id: parsed.data.sectionId, p_name: parsed.data.name });
  if (error) {
    if (error.message.includes('SECTION_NAME_DUPLICATE')) return { error: `This class already has a section named ${parsed.data.name.toUpperCase()}.` };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to rename sections.' };
    return { error: 'Could not rename the section. Try again.' };
  }
  revalidatePath('/academic-setup/classes-sections');
  return { error: null };
}

export async function deleteSection(sectionId: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(sectionId).success) return { error: 'Section not found.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_section', { p_section_id: sectionId });
  if (error) {
    if (error.message.includes('SECTION_HAS_STUDENTS')) return { error: 'This section has had students, so it cannot be deleted. Move them to another section, or rename this one instead.' };
    if (error.message.includes('SECTION_IN_USE')) return { error: 'This section is used elsewhere (for example in fees or exams), so it cannot be deleted.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to delete sections.' };
    return { error: 'Could not delete the section. Try again.' };
  }
  revalidatePath('/academic-setup/classes-sections');
  revalidatePath('/admissions/walk-in');
  return { error: null };
}

export async function updateSectionSetup(
  sectionId: string,
  v: { shift: 'MORNING' | 'AFTERNOON'; medium: 'ENGLISH' | 'URDU'; homeRoomId: string | null; homeRoomChanged: boolean },
): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_section_shift_medium', { p_section_id: sectionId, p_shift: v.shift, p_medium: v.medium });
  if (error) {
    if (error.message.includes('SECTION_HAS_LESSONS')) return { error: 'This section has lessons in a timetable. Clear its lessons on the Timetable page before changing its shift.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to change sections.' };
    return { error: 'Could not save the section. Try again.' };
  }
  if (v.homeRoomChanged) {
    const { error: roomError } = await supabase.rpc('set_section_home_room', { p_section_id: sectionId, p_room_id: v.homeRoomId as string });
    if (roomError) return { error: 'Saved, but the home room could not be set.' };
  }
  revalidatePath('/academic-setup/classes-sections');
  return { error: null };
}

/** Swaps a class with the one above or below it, which sets the order of promotion and of every class list. */
export async function moveClassLevel(id: string, neighbourId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('swap_class_level_ordinals', { p_id_a: id, p_id_b: neighbourId });
  if (error) return { error: error.message.includes('FORBIDDEN') ? 'You do not have permission to reorder classes.' : 'Could not move the class.' };
  revalidatePath('/academic-setup/classes-sections');
  return { error: null };
}
