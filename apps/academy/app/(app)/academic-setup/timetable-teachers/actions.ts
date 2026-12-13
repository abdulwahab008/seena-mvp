'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { createStaffLoginFor, type LoginSlip } from '@/lib/staff-login';
import { TEACHING_ROLES } from '@/lib/teaching-staff';
import { withFieldErrors } from '@/lib/field-errors';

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
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(p.error) };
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

/**
 * A username login for every active teacher without one, so they can be given subjects. Anyone whose
 * role was never recorded becomes a Subject Teacher. Returns the slips, shown once.
 */
export async function createTeacherLogins(): Promise<{ error: string | null; slips: LoginSlip[]; failed: string[] }> {
  const supabase = await supabaseServer();
  const { data: staff } = await supabase.from('staff').select('id, full_name, login_role, also_teaches').is('user_id', null).eq('employment_status', 'active').order('full_name');
  const teachers = (staff ?? []).filter((s) => !s.login_role || s.also_teaches || (TEACHING_ROLES as readonly string[]).includes(s.login_role));
  const slips: LoginSlip[] = [];
  const failed: string[] = [];
  // ponytail: one at a time; each makes an auth user, and a school has tens of teachers, not thousands.
  for (const t of teachers) {
    if (!t.login_role) {
      const { error } = await supabase.rpc('set_staff_login_role', { p_staff_id: t.id, p_role: 'subject_teacher' });
      if (error) {
        if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner or principal can give logins.', slips, failed };
        failed.push(t.full_name);
        continue;
      }
    }
    const r = await createStaffLoginFor(t.id);
    if (r.slip) slips.push(r.slip);
    else failed.push(`${t.full_name} (${r.error})`);
  }
  revalidatePath('/academic-setup/timetable-teachers');
  revalidatePath('/staff');
  return { error: null, slips, failed };
}
