'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';

const schema = z.object({
  sectionIds: z.array(z.string().uuid()).min(1, 'Choose a section.'),
  rows: z.array(z.object({ subjectId: z.string().uuid(), staffId: z.string().uuid().nullable() })).min(1, 'Nothing to save.'),
});

/**
 * Sets each subject's teacher in one or more sections (the second and later ones are the "copy to"
 * sections). Returns how many changed. Being assigned here is what lets a teacher take the subject in the timetable.
 */
export async function saveSectionTeachers(input: unknown): Promise<{ error: string | null; changed?: number }> {
  const p = schema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.' };
  const supabase = await supabaseServer();
  let changed = 0;
  for (const sectionId of p.data.sectionIds) {
    for (const row of p.data.rows) {
      const { data, error } = await supabase.rpc('set_section_subject_teacher', { p_section_id: sectionId, p_subject_id: row.subjectId, p_staff_id: row.staffId });
      if (error) {
        revalidatePath('/academic-setup/timetable-teachers');
        return { error: error.message.includes('FORBIDDEN') ? 'Only the owner or principal can assign teachers.' : 'Could not save every teacher. Try again.', changed };
      }
      if (!(data as { unchanged?: boolean } | null)?.unchanged) changed++;
    }
  }
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null, changed };
}

export async function setTeacherDays(userId: string, days: number[] | null): Promise<{ error: string | null }> {
  const p = z.object({ userId: z.string().uuid(), days: z.array(z.number().int().min(0).max(6)).min(1).nullable() }).safeParse({ userId, days });
  if (!p.success) return { error: 'Pick at least one day.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_teacher_days', { p_user_id: p.data.userId, p_days: p.data.days });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner or principal can set teaching days.' };
    if (error.message.includes('STAFF_NOT_FOUND')) return { error: 'This teacher has no staff record yet.' };
    return { error: 'Could not save the days.' };
  }
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null };
}
