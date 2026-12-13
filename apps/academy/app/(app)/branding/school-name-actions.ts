'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';

const schoolNameSchema = z.object({
  name: z.string().trim().min(2, 'Enter the school name').max(150, 'Keep it under 150 characters'),
  nameUr: z.string().trim().max(150, 'Keep it under 150 characters'),
});

/** The owner names the school: shown at the top of the app and the portals, and printed on every paper. */
export async function saveSchoolName(input: unknown): Promise<{ error: string | null }> {
  const parsed = schoolNameSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the name.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_school_name', { p_name: parsed.data.name, p_name_ur: parsed.data.nameUr || null });
  if (error) return { error: error.message.includes('FORBIDDEN') ? 'Only the owner can change the school name.' : 'Could not save the name. Try again.' };
  revalidatePath('/', 'layout');
  return { error: null };
}
