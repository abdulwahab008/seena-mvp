import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { siteUrl } from '@/lib/auth/recovery';
import { tempPassword } from '@/lib/auth/temp-password';
import { staffUsername } from '@/lib/auth/staff-username';
import { roleLabel } from '@/lib/staff-roles';

/** What goes on a printed login slip. The password is shown once and stored nowhere readable. */
export type LoginSlip = { name: string; role: string; username: string; password: string; signInUrl: string };

type Result = { error: string; slip?: undefined } | { error: null; slip: LoginSlip };

function message(m: string): string {
  if (m.includes('STAFF_ALREADY_HAS_LOGIN')) return 'This person already has a login.';
  if (m.includes('ROLE_NOT_SET')) return 'Choose their role first.';
  if (m.includes('USERNAME_INVALID')) return 'Usernames are 3 to 32 letters, numbers, dots, dashes or underscores.';
  if (m.includes('USERNAME_TAKEN')) return 'That username is already used in this school.';
  if (m.includes('FORBIDDEN')) return 'Only the owner or principal can give logins, and only for roles up to their own.';
  return 'Could not create the login. Try again.';
}

export async function schoolSignInUrl(): Promise<string> {
  const supabase = await supabaseServer();
  const { data } = await supabase.from('tenant').select('slug').limit(1).maybeSingle();
  return data?.slug ? `${siteUrl()}/login?school=${data.slug}` : `${siteUrl()}/login`;
}

/**
 * Creates a username login with a temporary password for a staff record, using the role saved on it.
 * With no username given, the suggested one is used, adding -2, -3… if it is taken.
 */
export async function createStaffLoginFor(staffId: string, username?: string): Promise<Result> {
  const supabase = await supabaseServer();
  const { data: staff } = await supabase.from('staff').select('full_name, employee_code, campus_id, login_role').eq('id', staffId).maybeSingle();
  if (!staff) return { error: 'Staff member not found.' };
  if (!staff.login_role) return { error: 'Choose their role first.' };

  const base = (username ?? staffUsername(staff.full_name, staff.employee_code)).trim().toLowerCase();
  const candidates = username ? [base] : [base, ...[2, 3, 4, 5].map((n) => `${base}-${n}`)];
  const admin = supabaseServiceRole();
  const password = tempPassword();

  for (const candidate of candidates) {
    const { data: hiddenEmail, error: checkError } = await supabase.rpc('user_account_login_email', {
      p_username: candidate,
      p_role: staff.login_role,
      p_campus_ids: [staff.campus_id],
    });
    if (checkError?.message.includes('USERNAME_TAKEN') && !username) continue;
    if (checkError || !hiddenEmail) return { error: message(checkError?.message ?? '') };

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: hiddenEmail,
      password,
      email_confirm: true,
      app_metadata: { must_change_password: true },
    });
    // A username once used by someone who has since been removed still holds its hidden address.
    if (createError?.code === 'email_exists' && !username) continue;
    if (createError || !created.user)
      return {
        error: createError?.code === 'email_exists' ? message('USERNAME_TAKEN') : message(''),
      };

    const { error: linkError } = await supabase.rpc('create_staff_login', {
      p_staff_id: staffId,
      p_user_id: created.user.id,
      p_username: candidate,
    });
    if (linkError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return { error: message(linkError.message) };
    }
    return {
      error: null,
      slip: {
        name: staff.full_name,
        role: roleLabel(staff.login_role),
        username: candidate,
        password,
        signInUrl: await schoolSignInUrl(),
      },
    };
  }
  return { error: 'Could not find a free username. Type one yourself.' };
}
