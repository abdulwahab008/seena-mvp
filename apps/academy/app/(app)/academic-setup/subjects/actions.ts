'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';

const SubjectSchema = z.object({
  id: z.string().uuid().optional(),
  code: z
    .string()
    .transform((v) => v.trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9-]{2,10}$/, 'Code is 2 to 10 letters, numbers or dashes')),
  name_en: z
    .string()
    .min(1, 'Subject name is required')
    .max(100, 'Name must be 100 characters or less')
    .transform((v) => v.trim()),
  subject_type: z.enum(['CORE', 'ELECTIVE', 'ADDITIONAL', 'NON_EXAMINABLE']).default('CORE'),
  is_examinable: z.boolean().default(true),
  default_max_marks: z.coerce.number().min(1).max(500).nullable().optional(),
  needs_room_type: z.enum(['SCIENCE_LAB', 'COMPUTER_LAB', 'HALL', 'LIBRARY', 'PRAYER_AREA', 'CLASSROOM']).nullable().optional(),
  double_periods: z.number().int().min(0).max(3).default(0),
});

async function saveRoomNeed(supabase: Awaited<ReturnType<typeof supabaseServer>>, id: string, d: z.output<typeof SubjectSchema>) {
  const [room, doubles] = await Promise.all([
    supabase.rpc('set_subject_room_type', { p_id: id, p_room_type: d.needs_room_type ?? null }),
    supabase.rpc('set_subject_double_periods', { p_id: id, p_doubles: d.double_periods }),
  ]);
  return room.error || doubles.error ? 'Saved, but its room or double periods could not be set.' : null;
}

export type SubjectInput = z.input<typeof SubjectSchema>;

export async function saveSubject(
  data: SubjectInput,
): Promise<{ error: string | null; id?: string }> {
  const parsed = SubjectSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();

  if (parsed.data.id) {
    // Update existing subject
    const { error } = await supabase.rpc('update_subject', {
      p_id: parsed.data.id,
      p_code: parsed.data.code,
      p_name_en: parsed.data.name_en,
      p_subject_type: parsed.data.subject_type,
      p_is_examinable: parsed.data.is_examinable,
      p_default_max_marks: parsed.data.default_max_marks ?? undefined,
      p_name_ur: parsed.data.name_en, // English only per user requirement
    });

    if (error) {
      if (error.message.includes('FORBIDDEN')) {
        return { error: 'You do not have permission to update subjects.' };
      }
      if (error.message.includes('uq_subject_tenant_code')) {
        return { error: `Subject code "${parsed.data.code}" is already in use.` };
      }
      return { error: 'Could not update the subject. Try again.' };
    }
    const roomError = await saveRoomNeed(supabase, parsed.data.id, parsed.data);
    if (roomError) return { error: roomError };
  } else {
    // Create new subject
    const { data: newId, error } = await supabase.rpc('create_subject', {
      p_code: parsed.data.code,
      p_name_en: parsed.data.name_en,
      p_name_ur: parsed.data.name_en, // English only per user requirement
      p_subject_type: parsed.data.subject_type,
      p_is_examinable: parsed.data.is_examinable,
      p_default_max_marks: parsed.data.default_max_marks ?? undefined,
    });

    if (error) {
      if (error.message.includes('FORBIDDEN')) {
        return { error: 'You do not have permission to create subjects.' };
      }
      if (error.message.includes('uq_subject_tenant_code')) {
        return { error: `Subject code "${parsed.data.code}" already exists.` };
      }
      return { error: 'Could not create the subject. Try again.' };
    }

    const roomError = await saveRoomNeed(supabase, newId as string, parsed.data);
    revalidatePath('/academic-setup/subjects');
    revalidatePath('/academic-setup/competency');
    revalidatePath('/academic-setup/curriculum');
    revalidatePath('/academic-setup/teachable-subjects');
    return { error: roomError, id: newId as string };
  }

  revalidatePath('/academic-setup/subjects');
  revalidatePath('/academic-setup/competency');
  revalidatePath('/academic-setup/curriculum');
  revalidatePath('/academic-setup/teachable-subjects');
  return { error: null, id: parsed.data.id };
}

export async function toggleSubjectActive(
  id: string,
  is_active: boolean,
): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_subject_active', {
    p_id: id,
    p_is_active: is_active,
  });

  if (error) {
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to modify subjects.' };
    }
    return { error: 'Could not change the subject status. Try again.' };
  }

  revalidatePath('/academic-setup/subjects');
  revalidatePath('/academic-setup/competency');
  revalidatePath('/academic-setup/curriculum');
  revalidatePath('/academic-setup/teachable-subjects');
  return { error: null };
}
