'use server';

import { z } from 'zod';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { expandUsernameLogin } from '@/lib/auth/login-id';
import { CAPTCHA_MESSAGE, captchaTokenFrom, isCaptchaRefusal } from '@/lib/auth/captcha';

const SignInSchema = z.object({
  email: z.string().min(1, 'Enter email or GR number'),
  password: z.string().min(1),
});

export type SignInState = { error: string | null; ok: boolean };

// Deliberately does NOT call next/navigation's redirect() here: this action
// is invoked directly from a client component (inside startTransition), not
// via <form action={...}> or useActionState's dispatch — redirect()'s
// special throw only gets intercepted by the client router through those
// two paths, and a bare call crashes with an unhandled client exception.
// The caller navigates on { ok: true } instead.
export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = SignInSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) return { error: 'Enter a valid email or GR number and password.', ok: false };

  const supabase = await supabaseServer();
  const admin = supabaseServiceRole();
  const typed = parsed.data.email.trim();
  const school = String(formData.get('school') ?? '').toLowerCase();
  const schoolCode = /^[a-z0-9-]{3,50}$/.test(school) ? school : null;
  const emailOf = (data: unknown) => (typeof data === 'string' && data ? data : null);
  const usernameAt = async (username: string, code: string) =>
    emailOf((await admin.rpc('resolve_username_login', { p_username: username, p_school_code: code })).data);
  // A GR number names a student of one school. Two schools can both have a "GR-1001", so it is
  // looked up inside the school named, or, with no school named, only when one school has it.
  const studentAt = async (gr: string, code: string | null) =>
    emailOf((await admin.rpc('resolve_student_login_at', { p_identifier: gr, p_school_code: code ?? undefined })).data);

  let targetEmail = expandUsernameLogin(typed);
  // username@school-code, or GR-number@school-code: any member with a username, whatever address
  // their login uses (invited staff keep their real email), then a student of that school.
  // (A school code has no dot in it and a real email's domain always has one, so this is never an email.)
  const atSchool = typed.match(/^([^@\s]{1,40})@([a-z0-9][a-z0-9-]{2,49})$/i);
  if (atSchool) {
    const resolved = (await usernameAt(atSchool[1]!, atSchool[2]!)) ?? (await studentAt(atSchool[1]!, atSchool[2]!.toLowerCase()));
    if (resolved) targetEmail = resolved;
  } else if (!typed.includes('@')) {
    if (schoolCode) {
      // On a school's own sign-in link (/login?school=code): a staff username or a GR number there.
      targetEmail = (await usernameAt(typed, schoolCode)) ?? (await studentAt(typed, schoolCode)) ?? expandUsernameLogin(`${typed}@${schoolCode}`);
    } else {
      // The plain sign-in page: a username or GR number that exactly one school uses.
      const resolved =
        emailOf((await admin.rpc('resolve_username_anywhere', { p_username: typed })).data) ?? (await studentAt(typed, null));
      if (resolved) targetEmail = resolved;
    }
  }
  // What the person typed, not what was found: the answer to a wrong sign-in must not tell a
  // stranger whether a username or GR number exists.
  const typedBareName = !typed.includes('@') && !schoolCode;

  const { data: locked } = await supabase.rpc('is_login_locked', { p_identifier: targetEmail });
  if (locked) {
    return { error: 'Too many failed attempts. Try again in 15 minutes.', ok: false };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: targetEmail,
    password: parsed.data.password,
    // Sent when the sign-in check is switched on (lib/auth/captcha.ts); the auth service checks it.
    options: { captchaToken: captchaTokenFrom(formData) },
  });
  // The password was never looked at, so this is not a wrong guess and is not counted as one.
  if (isCaptchaRefusal(error)) return { error: CAPTCHA_MESSAGE, ok: false };
  // Written via the service-role client, not the anon-key client above: the
  // outcome must be ground truth from this action's own signInWithPassword
  // call, not something a direct RPC caller could assert for themselves.
  await admin.rpc('register_login_attempt', { p_identifier: targetEmail, p_succeeded: !error });
  if (error) {
    // The auth service only says this after the password was right, so it tells a stranger nothing.
    if (error.code === 'email_not_confirmed') {
      return { error: 'Your email is not confirmed yet. Open the confirmation email we sent you, or ask your school to send the invitation again.', ok: false };
    }
    if (typedBareName) {
      return {
        error: "That sign-in did not match. Check the username or GR number and the password. If more than one school could use it, open your school's sign-in link, or type it as username@school-code.",
        ok: false,
      };
    }
    return { error: 'That sign-in did not match. Check your email, username or GR number and your password.', ok: false };
  }

  return { error: null, ok: true };
}
