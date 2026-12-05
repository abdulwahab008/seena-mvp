import { supabaseServer } from '@/lib/supabase/server';
import type { StaffDirectoryRow } from '@/app/(app)/staff/directory/actions';

/** search_staff() has no role column; most staff have a role but no designation, so the role is shown in its place. */
export async function withLoginRoles(rows: Omit<StaffDirectoryRow, 'role'>[]): Promise<StaffDirectoryRow[]> {
  if (rows.length === 0) return [];
  const supabase = await supabaseServer();
  const { data } = await supabase.from('staff').select('id, login_role').in('id', rows.map((r) => r.staff_id));
  const roleOf = new Map((data ?? []).map((s) => [s.id, s.login_role as string | null]));
  return rows.map((r) => ({ ...r, role: roleOf.get(r.staff_id) ?? null }));
}
