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
 * sections). Returns how many changed and the subjects whose teacher has no competency on record.
 */
export async function saveSectionTeachers(input: unknown): Promise<{ error: string | null; changed?: number; noCompetency?: number }> {
  const p = schema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.' };
  const supabase = await supabaseServer();
  let changed = 0;
  let noCompetency = 0;
  for (const sectionId of p.data.sectionIds) {
    for (const row of p.data.rows) {
      const { data, error } = await supabase.rpc('set_section_subject_teacher', { p_section_id: sectionId, p_subject_id: row.subjectId, p_staff_id: row.staffId });
      if (error) {
        revalidatePath('/academic-setup/timetable-teachers');
        return { error: error.message.includes('FORBIDDEN') ? 'Only the owner or principal can assign teachers.' : 'Could not save every teacher. Try again.', changed };
      }
      const r = (data ?? {}) as { unchanged?: boolean; warning?: string | null };
      if (!r.unchanged) changed++;
      if (r.warning === 'NO_COMPETENCY_ON_RECORD') noCompetency++;
    }
  }
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null, changed, noCompetency };
}
