'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tempPassword } from '@/lib/auth/temp-password';
import { getCurrentActor } from '@/lib/hr/current-role';
import { IMPERSONATION_WRITE_BLOCKED_MESSAGE, isImpersonationWriteBlocked } from '@/lib/impersonation';
import { loginName, schoolSignIn, type LoginSlip } from '@/lib/staff-login';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';

function message(m: string): string {
  if (isImpersonationWriteBlocked(m)) return IMPERSONATION_WRITE_BLOCKED_MESSAGE;
  if (m.includes('NOT_ENROLLED')) return 'Put the student in a class first.';
  if (m.includes('LOGIN_EXISTS')) return 'This student already has a login.';
  if (m.includes('FORBIDDEN')) return 'Only the owner or a principal can create student logins.';
  return 'Could not create the login. Try again.';
}

/** One student's login with a temporary password, returned once for the slip. */
export async function createStudentLogin(studentId: string): Promise<{ error: string | null; slip?: LoginSlip }> {
  if (!z.string().uuid().safeParse(studentId).success) return { error: 'Student not found.' };
  const actor = await getCurrentActor();
  if (!actor || !['super_admin', 'owner', 'principal'].includes(actor.role)) return { error: message('FORBIDDEN') };

  const supabase = await supabaseServer();
  const [{ data: student }, { data: account }] = await Promise.all([
    supabase.from('student').select('name_en, gr_number').eq('id', studentId).is('deleted_at', null).maybeSingle(),
    supabase.from('student_portal_account').select('id').eq('student_id', studentId).maybeSingle(),
  ]);
  if (!student) return { error: 'Student not found.' };
  if (account) return { error: message('LOGIN_EXISTS') };

  const admin = supabaseServiceRole();
  const password = tempPassword();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: `student.${studentId}@student.seena.local`,
    password,
    email_confirm: true,
    user_metadata: { student_id: studentId, gr_number: student.gr_number },
  });
  if (createError || !created.user) return { error: message(createError?.code === 'email_exists' ? 'LOGIN_EXISTS' : '') };

  const { error } = await supabase.rpc('link_student_login', { p_student_id: studentId, p_user_id: created.user.id });
  if (error) {
    await admin.auth.admin.deleteUser(created.user.id);
    return { error: message(error.message) };
  }

  const signIn = await schoolSignIn();
  revalidatePath(`/students/${studentId}`);
  return { error: null, slip: { name: student.name_en, role: 'Student', username: loginName(student.gr_number, signIn.code), password, signInUrl: signIn.url } };
}
