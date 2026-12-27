import type { supabaseServer } from '@/lib/supabase/server';

export const TEACHING_ROLES = ['subject_teacher', 'class_teacher', 'head_of_department', 'vice_principal', 'principal'] as const;

/** Active staff who can be given lessons: the teaching roles, plus anyone marked "Also teaches" on their profile. */
export async function teachingStaff(supabase: Awaited<ReturnType<typeof supabaseServer>>) {
  const [{ data: teachers }, { data: alsoTeach }] = await Promise.all([
    supabase.from('app_user').select('user_id, full_name, app_role').in('app_role', TEACHING_ROLES).eq('status', 'active'),
    supabase.from('staff').select('user_id').eq('also_teaches', true).eq('employment_status', 'active').not('user_id', 'is', null),
  ]);
  const extraIds = (alsoTeach ?? []).flatMap((s) => (s.user_id && !(teachers ?? []).some((t) => t.user_id === s.user_id) ? [s.user_id] : []));
  const { data: extra } = extraIds.length
    ? await supabase.from('app_user').select('user_id, full_name, app_role').in('user_id', extraIds).eq('status', 'active')
    : { data: [] };
  return [...(teachers ?? []), ...(extra ?? [])].sort((a, b) => a.full_name.localeCompare(b.full_name));
}
