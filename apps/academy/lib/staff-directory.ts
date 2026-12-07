import { supabaseServer } from '@/lib/supabase/server';
import type { StaffDirectoryRow } from '@/app/(app)/staff/directory/actions';

/**
 * search_staff() has no role column; most staff have a role but no designation, so the role is shown in
 * its place: the one saved on the staff record, or else the role their login has.
 */
export async function withLoginRoles(rows: Omit<StaffDirectoryRow, 'role' | 'login' | 'alsoTeaches'>[]): Promise<StaffDirectoryRow[]> {
  if (rows.length === 0) return [];
  const supabase = await supabaseServer();
  const { data: staff } = await supabase.from('staff').select('id, login_role, user_id, also_teaches').in('id', rows.map((r) => r.staff_id));
  const userIds = (staff ?? []).flatMap((s) => (s.user_id ? [s.user_id] : []));
  const { data: users } = userIds.length ? await supabase.from('app_user').select('user_id, app_role, username, status').in('user_id', userIds) : { data: [] };
  const userOf = new Map((users ?? []).map((u) => [u.user_id, u]));
  const byId = new Map(
    (staff ?? []).map((s) => {
      const u = s.user_id ? userOf.get(s.user_id) : undefined;
      return [
        s.id,
        {
          role: (s.login_role as string | null) ?? (u?.app_role as string | undefined) ?? null,
          login: u ? { username: (u.username as string | null) ?? null, active: u.status === 'active' } : null,
          alsoTeaches: s.also_teaches,
        },
      ];
    }),
  );
  return rows.map((r) => ({ ...r, role: byId.get(r.staff_id)?.role ?? null, login: byId.get(r.staff_id)?.login ?? null, alsoTeaches: byId.get(r.staff_id)?.alsoTeaches ?? false }));
}
