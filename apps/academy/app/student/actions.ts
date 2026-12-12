'use server';

import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { requireSession } from '@/lib/auth/require-session';
import { revalidatePath } from 'next/cache';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

// The same length rule as every other account (supabase/config.toml: minimum_password_length).
const STUDENT_PASSWORD_MIN_LENGTH = 10;

const PasswordChangeSchema = z.object({
  newPassword: z.string().min(STUDENT_PASSWORD_MIN_LENGTH, `Password must be at least ${STUDENT_PASSWORD_MIN_LENGTH} characters long`),
  confirmPassword: z.string().min(1, 'Confirm password must match'),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

function mapPasswordChangeError(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('PASSWORD_TOO_SHORT')) return `Password must be at least ${STUDENT_PASSWORD_MIN_LENGTH} characters long`;
  if (m.includes('PASSWORD_UNCHANGED')) return 'Choose a password different from the one the school gave you.';
  if (m.includes('CURRENT_PASSWORD_WRONG')) return 'Your current password is needed to set a new one. Ask the school office to reset it.';
  if (m.includes('FORBIDDEN')) return 'This page is for student logins only.';
  return unexpected(message, 'student', 'Could not update the password. Please try again.');
}

export type PasswordChangeState = {
  error: string | null;
  success: boolean;
};

export async function changeStudentPasswordAction(
  _prevState: PasswordChangeState,
  formData: FormData
): Promise<PasswordChangeState> {
  await requireSession();
  const parsed = PasswordChangeSchema.safeParse({
    newPassword: formData.get('newPassword'),
    confirmPassword: formData.get('confirmPassword'),
  });

  if (!parsed.success) {
    const errorMsg = parsed.error.issues[0]?.message ?? 'Invalid password input';
    return { error: errorMsg, success: false, ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();

  // Call security-definer RPC change_student_password
  const { error } = await supabase.rpc('change_student_password', {
    p_new_password: parsed.data.newPassword,
  });

  if (error) {
    return { error: mapPasswordChangeError(error.message), success: false };
  }

  revalidatePath('/student', 'layout');
  return { error: null, success: true };
}
