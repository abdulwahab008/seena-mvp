'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { ROLE_REFUSED, STAFF_ROLES, isRoleRefusal, roleLabel } from '@/lib/staff-roles';
import { deliverInvitation, type InviteDelivery } from '@/lib/staff-invite';
import { siteUrl } from '@/lib/auth/recovery';
import { todayPk } from '@/lib/dates';
import { createStaffLoginFor, loginName, schoolSignIn, type LoginSlip } from '@/lib/staff-login';
import { tempPassword } from '@/lib/auth/temp-password';
import { resetAccountPassword } from '../users/actions';
import { withFieldErrors } from '@/lib/field-errors';

const CORE_STAFF_ROLES = STAFF_ROLES;

const InviteSchema = z.object({
  email: z.string().email('Must be a valid email address'),
  role: z.enum(CORE_STAFF_ROLES),
});

export type InviteState = { error: string | null; delivery?: InviteDelivery | null };

export async function inviteStaff(
  campusId: string,
  _prev: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const parsed = InviteSchema.safeParse({
    email: formData.get('email'),
    role: formData.get('role'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data: invitationId, error } = await supabase.rpc('invite_user', {
    p_email: parsed.data.email,
    p_role: parsed.data.role,
    p_campus_ids: [campusId],
  });
  if (error) {
    if (error.message.includes('FORBIDDEN'))
      return { error: 'Your role cannot invite someone as this role.' };
    return { error: 'Could not create the invitation.' };
  }

  const delivery = await deliverInvitation(invitationId);
  revalidatePath('/staff');
  return { error: null, delivery };
}

// Only someone who could have created the invitation may see its link or resend it.
async function manageableInvitation(invitationId: string): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data: allowed } = await supabase.rpc('can_manage_invitation', {
    p_invitation_id: invitationId,
  });
  return allowed ? null : 'You cannot manage this invitation.';
}

export async function getInvitationLink(
  invitationId: string,
): Promise<{ error: string | null; delivery?: InviteDelivery | null }> {
  const denied = await manageableInvitation(invitationId);
  if (denied) return { error: denied };
  const { data } = await supabaseServiceRole()
    .from('tenant_invitation')
    .select('token')
    .eq('id', invitationId)
    .single();
  return {
    error: null,
    delivery: { link: `${siteUrl()}/accept-invite/${data?.token}`, emailed: false, note: null },
  };
}

export async function resendInvitation(
  invitationId: string,
): Promise<{ error: string | null; delivery?: InviteDelivery | null }> {
  const denied = await manageableInvitation(invitationId);
  if (denied) return { error: denied };
  return { error: null, delivery: await deliverInvitation(invitationId) };
}

export async function revokeInvitation(invitationId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('revoke_invitation', { p_invitation_id: invitationId });
  if (error)
    return {
      error: error.message.includes('FORBIDDEN')
        ? 'You cannot manage this invitation.'
        : 'Could not revoke the invitation.',
    };
  revalidatePath('/staff');
  return { error: null };
}

const RegisterStaffSchema = z.object({
  campusId: z.string().uuid('Valid campus is required'),
  fullName: z.string().min(2, 'Full name must be at least 2 characters').max(200),
  fullNameUr: z.string().max(200).optional(),
  gender: z.enum(['male', 'female', 'other']),
  idDocumentType: z.enum(['cnic', 'passport']).default('cnic'),
  cnic: z.string().optional(),
  passportNo: z.string().optional(),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth required (YYYY-MM-DD)'),
  doj: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of joining required (YYYY-MM-DD)'),
  contractType: z.enum(['permanent', 'contractual', 'visiting']).default('permanent'),
  mobile: z.string().min(10, 'Mobile number is required (e.g. 0300-1234567)').max(25),
  altMobile: z.string().max(25).optional(),
  address: z.string().max(500).optional(),
  emergencyContact: z.string().max(100).optional(),
  role: z.enum(CORE_STAFF_ROLES).default('subject_teacher'),
  departmentId: z.string().uuid().optional().or(z.literal('')),
  email: z.string().email('Invalid email address').optional().or(z.literal('')),
})
  .refine((v) => v.dob <= `${Number(todayPk().slice(0, 4)) - 16}${todayPk().slice(4)}`, {
    message: 'Check the date of birth: staff must be at least 16 years old.',
  })
  .refine((v) => v.doj > v.dob, { message: 'The date of joining must be after the date of birth.' });

export async function registerStaffMember(formData: FormData): Promise<{
  error: string | null;
  data?: {
    staff_id: string;
    employee_code: string;
    full_name: string;
    invitation_id?: string | null;
  };
  delivery?: InviteDelivery | null;
  /** An email was given, but the person registering may not hand out a login: the record is saved without one. */
  loginSkipped?: boolean;
}> {
  const emailVal = formData.get('email');
  const deptVal = formData.get('departmentId');
  const parsed = RegisterStaffSchema.safeParse({
    campusId: formData.get('campusId'),
    fullName: formData.get('fullName'),
    fullNameUr: formData.get('fullNameUr') || undefined,
    gender: formData.get('gender'),
    idDocumentType: formData.get('idDocumentType') || 'cnic',
    cnic: formData.get('cnic') || undefined,
    passportNo: formData.get('passportNo') || undefined,
    dob: formData.get('dob'),
    doj: formData.get('doj'),
    contractType: formData.get('contractType') || 'permanent',
    mobile: formData.get('mobile'),
    altMobile: formData.get('altMobile') || undefined,
    address: formData.get('address') || undefined,
    emergencyContact: formData.get('emergencyContact') || undefined,
    role: formData.get('role') || 'subject_teacher',
    departmentId: deptVal && String(deptVal).trim() !== '' ? String(deptVal).trim() : undefined,
    email: emailVal && String(emailVal).trim() !== '' ? String(emailVal).trim() : undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input', ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('register_staff_member', {
    p_campus_id: parsed.data.campusId,
    p_full_name: parsed.data.fullName.trim(),
    p_gender: parsed.data.gender,
    p_id_document_type: parsed.data.idDocumentType,
    p_cnic: parsed.data.cnic?.trim() || undefined,
    p_passport_no: parsed.data.passportNo?.trim() || undefined,
    p_full_name_ur: parsed.data.fullNameUr?.trim() || undefined,
    p_contract_type: parsed.data.contractType,
    p_dob: parsed.data.dob,
    p_doj: parsed.data.doj,
    p_mobile: parsed.data.mobile?.trim() || undefined,
    p_alt_mobile: parsed.data.altMobile?.trim() || undefined,
    p_address: parsed.data.address?.trim() || undefined,
    p_emergency_contact: parsed.data.emergencyContact?.trim() || undefined,
    p_role: parsed.data.role,
    p_email: parsed.data.email || undefined,
    p_department_id: parsed.data.departmentId || undefined,
  });

  if (error) {
    if (error.message.includes('CNIC_CONFLICT')) {
      return {
        error: error.details || 'A staff member with this CNIC already exists in the system.',
      };
    }
    if (error.message.includes('CNIC_REQUIRED')) {
      return { error: 'National ID Card (CNIC) is required.' };
    }
    if (isRoleRefusal(error)) return { error: ROLE_REFUSED };
    if (error.message.includes('FORBIDDEN')) {
      return { error: 'You do not have permission to register staff.' };
    }
    return { error: error.message || 'Failed to register staff member.' };
  }

  revalidatePath('/staff');
  revalidatePath('/staff/directory');
  revalidatePath('/staff/departments');
  const created = data as {
    staff_id: string;
    employee_code: string;
    full_name: string;
    invitation_id?: string | null;
    login_skipped?: boolean;
  };
  const delivery = created.invitation_id ? await deliverInvitation(created.invitation_id) : null;
  return { error: null, data: created, delivery, loginSkipped: created.login_skipped === true };
}

const StaffLoginSchema = z.object({
  staffId: z.string().uuid(),
  email: z.string().trim().email('Enter a valid email address'),
  role: z.enum(CORE_STAFF_ROLES),
});

/** Invites a login for an existing staff record; accepting it links the login to the record. */
export async function inviteStaffLogin(input: unknown): Promise<InviteState> {
  const parsed = StaffLoginSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { data: invitationId, error } = await supabase.rpc('invite_staff_login', {
    p_staff_id: parsed.data.staffId,
    p_email: parsed.data.email,
    p_role: parsed.data.role,
  });
  if (error) {
    if (error.message.includes('STAFF_ALREADY_HAS_LOGIN')) return { error: 'This person already has a login.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner or principal can give logins, and only for roles up to their own.' };
    return { error: 'Could not create the invitation.' };
  }
  const delivery = await deliverInvitation(invitationId);
  revalidatePath('/staff');
  revalidatePath(`/staff/${parsed.data.staffId}`);
  revalidatePath('/academic-setup/timetable-teachers');
  return { error: null, delivery };
}

const UsernameLoginSchema = z.object({
  staffId: z.string().uuid(),
  role: z.enum(CORE_STAFF_ROLES, { message: 'Choose their role' }),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, 'Use 3 to 32 letters, numbers, dots, dashes or underscores'),
});

/** Gives a staff record a username and temporary password, shown once on a slip. */
export async function createStaffLogin(input: unknown): Promise<{ error: string | null; slip?: LoginSlip }> {
  const parsed = UsernameLoginSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error: roleError } = await supabase.rpc('set_staff_login_role', { p_staff_id: parsed.data.staffId, p_role: parsed.data.role });
  if (roleError) return { error: isRoleRefusal(roleError) ? ROLE_REFUSED : roleError.message.includes('FORBIDDEN') ? 'Only the owner or principal can give logins.' : 'This person already has a login.' };
  // No revalidatePath: it re-renders the open page, which drops this person and the one-time password slip.
  // The pages that show logins are dynamic, so they are fresh on the next visit anyway.
  return createStaffLoginFor(parsed.data.staffId, parsed.data.username);
}

/** A new temporary password for a staff member who signs in with a username; they choose their own at next sign-in. */
export async function resetStaffPassword(staffId: string): Promise<{ error: string | null; slip?: LoginSlip }> {
  if (!z.string().uuid().safeParse(staffId).success) return { error: 'Staff member not found.' };
  const supabase = await supabaseServer();
  const { data: staff } = await supabase.from('staff').select('full_name, user_id').eq('id', staffId).maybeSingle();
  if (!staff?.user_id) return { error: 'This person has no login yet.' };
  const { data: user } = await supabase.from('app_user').select('username, app_role').eq('user_id', staff.user_id).maybeSingle();
  if (!user?.username) return { error: 'They sign in with their email, so they can use "Forgot password" on the sign-in page.' };
  const password = tempPassword();
  const r = await resetAccountPassword(staff.user_id, password);
  if (r.error) return { error: r.error };
  const signIn = await schoolSignIn();
  return { error: null, slip: { name: staff.full_name, role: roleLabel(user.app_role), username: loginName(user.username, signIn.code), password, signInUrl: signIn.url } };
}
