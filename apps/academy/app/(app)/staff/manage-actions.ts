'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { ROLE_REFUSED, STAFF_ROLES, isRoleRefusal } from '@/lib/staff-roles';
import { staffDetailsSchema, type StaffDetails } from '@/lib/staff-details';
import { withFieldErrors } from '@/lib/field-errors';

type Result = { error: string | null };

function refresh(staffId: string) {
  revalidatePath('/staff/directory');
  revalidatePath(`/staff/${staffId}`);
  revalidatePath('/academic-setup/timetable-teachers');
}

function message(m: string, fallback: string): string {
  if (m.includes('FORBIDDEN')) return 'You are not allowed to do that for this person.';
  if (m.includes('USERNAME_TAKEN')) return 'That username is already used in this school.';
  if (m.includes('USERNAME_INVALID')) return 'Usernames are 3 to 32 letters, numbers, dots, dashes or underscores.';
  if (m.includes('EMAIL_LOGIN')) return 'They sign in with an email address, so there is no username to change.';
  if (m.includes('ACCOUNT_TERMINATED')) return 'This person has left the school, so their login stays off.';
  return fallback;
}

const staffId = z.string().uuid();

/** What the edit form starts from. Date of birth and contact details are read as HR, the way the profile shows them. */
export async function getStaffDetails(id: string): Promise<{ error: string | null; details?: StaffDetails }> {
  if (!staffId.safeParse(id).success) return { error: 'Staff member not found.' };
  const supabase = await supabaseServer();
  const [{ data: s }, { data: identity }, { data: contact }] = await Promise.all([
    supabase.from('staff').select('full_name, full_name_ur, gender, doj, contract_type, designation_id, department_id, also_teaches').eq('id', id).maybeSingle(),
    supabase.rpc('staff_identity', { p_staff_id: id }),
    supabase.from('staff_private_contact').select('mobile, alt_mobile, address, emergency_contact').eq('staff_id', id).maybeSingle(),
  ]);
  if (!s) return { error: 'Staff member not found.' };
  return {
    error: null,
    details: {
      fullName: s.full_name,
      fullNameUr: s.full_name_ur ?? '',
      gender: s.gender as StaffDetails['gender'],
      dob: identity?.[0]?.dob ?? '',
      doj: s.doj ?? '',
      contractType: (s.contract_type as StaffDetails['contractType']) ?? 'permanent',
      designationId: s.designation_id ?? '',
      departmentId: s.department_id ?? '',
      mobile: contact?.mobile ?? '',
      altMobile: contact?.alt_mobile ?? '',
      address: contact?.address ?? '',
      emergencyContact: contact?.emergency_contact ?? '',
      alsoTeaches: s.also_teaches,
    },
  };
}

export async function updateStaffDetails(id: string, input: unknown): Promise<Result> {
  const p = staffDetailsSchema.safeParse(input);
  if (!staffId.safeParse(id).success || !p.success) return { error: p.success ? 'Staff member not found.' : (p.error.issues[0]?.message ?? 'Check the form.'), ...(p.success ? {} : withFieldErrors(p.error)) };
  const v = p.data;
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('update_staff_details', {
    p_staff_id: id,
    p_full_name: v.fullName,
    p_full_name_ur: v.fullNameUr || null,
    p_gender: v.gender,
    p_dob: v.dob || null,
    p_doj: v.doj || null,
    p_contract_type: v.contractType,
    p_designation_id: v.designationId || null,
    p_department_id: v.departmentId || null,
    p_mobile: v.mobile || null,
    p_alt_mobile: v.altMobile || null,
    p_address: v.address || null,
    p_emergency_contact: v.emergencyContact || null,
    p_also_teaches: v.alsoTeaches,
  });
  if (error) return { error: message(error.message, 'Could not save the details. Try again.') };
  refresh(id);
  return { error: null };
}

export async function changeStaffRole(id: string, role: string): Promise<Result> {
  const r = z.enum(STAFF_ROLES).safeParse(role);
  if (!staffId.safeParse(id).success || !r.success) return { error: 'Choose a role.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_staff_role', { p_staff_id: id, p_role: r.data });
  if (error) return { error: isRoleRefusal(error) ? ROLE_REFUSED : message(error.message, 'Could not change the role. Try again.') };
  refresh(id);
  return { error: null };
}

/** A new username for a username login: the record first, then the hidden address Supabase signs them in with. */
export async function changeStaffUsername(id: string, username: string): Promise<{ error: string | null; loginName?: string }> {
  if (!staffId.safeParse(id).success) return { error: 'Staff member not found.' };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('set_staff_username', { p_staff_id: id, p_username: username });
  if (error) return { error: message(error.message, 'Could not change the username. Try again.') };
  const r = data as { user_id: string; email: string; old_username: string };
  const { error: authError } = await supabaseServiceRole().auth.admin.updateUserById(r.user_id, { email: r.email, email_confirm: true });
  if (authError) {
    await supabase.rpc('set_staff_username', { p_staff_id: id, p_username: r.old_username });
    return { error: authError.code === 'email_exists' ? 'That username was used before in this school. Choose another.' : 'Could not change the username. Try again.' };
  }
  const { data: tenant } = await supabase.from('tenant').select('slug').limit(1).maybeSingle();
  refresh(id);
  return { error: null, loginName: `${r.email.split('@')[0]}@${tenant?.slug ?? ''}` };
}

export async function setStaffLoginActive(id: string, active: boolean): Promise<Result> {
  if (!staffId.safeParse(id).success) return { error: 'Staff member not found.' };
  const supabase = await supabaseServer();
  const { data: s } = await supabase.from('staff').select('user_id').eq('id', id).maybeSingle();
  if (!s?.user_id) return { error: 'This person has no login.' };
  const { error } = await supabase.rpc('set_user_account_active', { p_user_id: s.user_id, p_active: active });
  if (error) return { error: message(error.message, 'Could not change the login. Try again.') };
  refresh(id);
  return { error: null };
}

/** Removes a record added by mistake, with its login, while nothing is recorded against it. */
export async function deleteStaffAddedByMistake(id: string): Promise<Result> {
  if (!staffId.safeParse(id).success) return { error: 'Staff member not found.' };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('delete_staff_added_by_mistake', { p_staff_id: id });
  if (error) {
    if (error.message.includes('STAFF_HAS_RECORDS'))
      return { error: `They already have records here (${(error.details ?? '').replaceAll('_', ' ')}), so they cannot be deleted. Use "Leaves the school" instead.` };
    return { error: message(error.message, 'Could not delete the record. Try again.') };
  }
  const r = data as { user_id: string | null };
  if (r.user_id) await supabaseServiceRole().auth.admin.deleteUser(r.user_id);
  revalidatePath('/staff/directory');
  revalidatePath('/staff');
  return { error: null };
}
