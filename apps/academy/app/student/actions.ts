'use server';

import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { requireSession } from '@/lib/auth/require-session';
import { revalidatePath } from 'next/cache';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

// The same length rule as every other account (supabase/config.toml: minimum_password_length).
const STUDENT_PASSWORD_MIN_LENGTH = 10;

// Messages in the student's own language (English or Urdu), like the rest of the student pages.
const min = { min: String(STUDENT_PASSWORD_MIN_LENGTH) };
const passwordChangeSchema = (lang: Lang) =>
  z.object({
    newPassword: z.string().min(STUDENT_PASSWORD_MIN_LENGTH, t(lang, 'student.pw.tooShort', min)),
    confirmPassword: z.string().min(1, t(lang, 'student.pw.confirmMissing')),
  }).refine((data) => data.newPassword === data.confirmPassword, {
    message: t(lang, 'student.pw.mismatch'),
    path: ['confirmPassword'],
  });

function mapPasswordChangeError(lang: Lang, message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('PASSWORD_TOO_SHORT')) return t(lang, 'student.pw.tooShort', min);
  if (m.includes('PASSWORD_UNCHANGED')) return t(lang, 'student.pw.unchanged');
  if (m.includes('CURRENT_PASSWORD_WRONG')) return t(lang, 'student.pw.currentWrong');
  if (m.includes('FORBIDDEN')) return t(lang, 'student.pw.forbidden');
  return unexpected(message, 'student', t(lang, 'student.pw.failed'));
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
  const lang = await getLang();
  const parsed = passwordChangeSchema(lang).safeParse({
    newPassword: formData.get('newPassword'),
    confirmPassword: formData.get('confirmPassword'),
  });

  if (!parsed.success) {
    const errorMsg = parsed.error.issues[0]?.message ?? t(lang, 'student.pw.failed');
    return { error: errorMsg, success: false, ...withFieldErrors(parsed.error) };
  }

  const supabase = await supabaseServer();

  // Call security-definer RPC change_student_password
  const { error } = await supabase.rpc('change_student_password', {
    p_new_password: parsed.data.newPassword,
  });

  if (error) {
    return { error: mapPasswordChangeError(lang, error.message), success: false };
  }

  revalidatePath('/student', 'layout');
  return { error: null, success: true };
}
