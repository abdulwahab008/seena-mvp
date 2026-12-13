'use server';

import { searchStaffSchema } from '@/lib/validation/staff';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { withLoginRoles } from '@/lib/staff-directory';
import { ROLE_REFUSED, STAFF_ROLES, isRoleRefusal } from '@/lib/staff-roles';
import { withFieldErrors } from '@/lib/field-errors';

export type StaffDirectoryRow = {
  staff_id: string;
  employee_code: string;
  full_name: string;
  full_name_ur: string | null;
  designation: string | null;
  department: string | null;
  gender: string;
  employment_status: string;
  is_former: boolean;
  mobile: string | null;
  identity_document_number: string | null;
  /** The role their login has or will have; shown where no designation is set. */
  role: string | null;
  /** Null when they have no login yet. */
  login: { username: string | null; active: boolean } | null;
  alsoTeaches: boolean;
};

export type SearchStaffState = { error: string | null; results: StaffDirectoryRow[] | null };

// FR-D19: search_staff() itself decides whether mobile/identity_document_number
// are populated, based on the caller's role — nothing to gate here.
export async function searchStaffDirectory(_prev: SearchStaffState, formData: FormData): Promise<SearchStaffState> {
  const parsed = searchStaffSchema.safeParse({
    q: formData.get('q') || undefined,
    includeFormer: formData.get('includeFormer') === 'on',
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error), results: null };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('search_staff', {
    p_q: parsed.data.q,
    p_include_former: parsed.data.includeFormer ?? false,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to search the staff directory.', results: null };
    return { error: 'Could not search the staff directory.', results: null };
  }

  return { error: null, results: await withLoginRoles((data as Omit<StaffDirectoryRow, 'role' | 'login' | 'alsoTeaches'>[]) ?? []) };
}

const bulkSchema = z.object({ staffIds: z.array(z.string().uuid()).min(1, 'Select at least one person.').max(500), departmentId: z.string().uuid().nullable() });

/** Puts every selected staff member in one department (or none), each through assign_staff_department(). */
export async function assignDepartmentToStaff(input: unknown): Promise<{ error: string | null; done?: number }> {
  const p = bulkSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the selection.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  let done = 0;
  for (const staffId of p.data.staffIds) {
    const { error } = await supabase.rpc('assign_staff_department', { p_staff_id: staffId, p_department_id: p.data.departmentId });
    if (error) {
      revalidatePath('/staff/directory');
      return { error: error.message.includes('FORBIDDEN') ? 'Only HR, the principal or the owner can change departments.' : `Saved ${done}; the rest could not be changed. Try again.`, done };
    }
    done++;
  }
  revalidatePath('/staff/directory');
  revalidatePath('/staff/departments');
  return { error: null, done };
}

const roleSchema = z.object({ staffIds: z.array(z.string().uuid()).min(1, 'Select at least one person.').max(500), role: z.enum(STAFF_ROLES) });

/**
 * Sets the role of every selected staff member who has no login yet (set_staff_login_role()). Someone who
 * already signs in keeps the role their login has; change it under Setup → User Accounts.
 */
export async function setRoleForStaff(input: unknown): Promise<{ error: string | null; done?: number; skipped?: number }> {
  const p = roleSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the selection.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  let done = 0;
  let skipped = 0;
  for (const staffId of p.data.staffIds) {
    const { error } = await supabase.rpc('set_staff_login_role', { p_staff_id: staffId, p_role: p.data.role });
    if (!error) done++;
    else if (error.message.includes('STAFF_NOT_FOUND')) skipped++;
    else {
      revalidatePath('/staff/directory');
      return { error: isRoleRefusal(error) ? ROLE_REFUSED : error.message.includes('FORBIDDEN') ? 'Only HR, the principal or the owner can set roles.' : `Saved ${done}; the rest could not be changed. Try again.`, done, skipped };
    }
  }
  revalidatePath('/staff/directory');
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null, done, skipped };
}
