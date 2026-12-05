import { supabaseServer } from '@/lib/supabase/server';
import type { StaffDirectoryRow } from '@/app/(app)/staff/directory/actions';

/**
 * search_staff() has no role column; most staff have a role but no designation, so the role is shown in
 * its place: the one saved on the staff record, or else the role their login has.
 */
export async function withLoginRoles(rows: Omit<StaffDirectoryRow, 'role'>[]): Promise<StaffDirectoryRow[]> {
  if (rows.length === 0) return [];
  const supabase = await supabaseServer();
  const { data: staff } = await supabase.from('staff').select('id, login_role, user_id').in('id', rows.map((r) => r.staff_id));
  const userIds = (staff ?? []).flatMap((s) => (!s.login_role && s.user_id ? [s.user_id] : []));
  const { data: users } = userIds.length ? await supabase.from('app_user').select('user_id, app_role').in('user_id', userIds) : { data: [] };
  const loginRole = new Map((users ?? []).map((u) => [u.user_id, u.app_role as string]));
  const roleOf = new Map((staff ?? []).map((s) => [s.id, (s.login_role as string | null) ?? (s.user_id ? loginRole.get(s.user_id) : undefined) ?? null]));
  return rows.map((r) => ({ ...r, role: roleOf.get(r.staff_id) ?? null }));
}
