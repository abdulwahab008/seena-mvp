'use server';

import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { CAPTCHA_MESSAGE, captchaTokenFrom, isCaptchaRefusal } from '@/lib/auth/captcha';

function toGoTruePhone(phoneE164: string): string {
  return phoneE164.replace(/^\+/, '');
}

function mapActivateError(message: string): string {
  if (message.includes('INVITE_EXPIRED')) return 'This invite has expired. Ask the school to send a new one.';
  if (message.includes('INVITE_ALREADY_USED')) return 'This invite has already been used.';
  if (message.includes('INVITE_NOT_FOUND')) return 'This invite link is not valid.';
  if (message.includes('INVITE_PHONE_MISMATCH')) return 'This code was not sent to the phone number on this invite.';
  if (message.includes('GUARDIAN_ALREADY_ACTIVE')) return 'This account is already active. Try signing in instead.';
  if (message.includes('PHONE_NOT_VERIFIED')) return 'Enter the code that was sent to your phone to finish.';
  return unexpected(message, 'guardian/activate/[token]');
}

export type RequestActivationCodeState = { error: string | null; phone: string | null };

// FR-C11: the phone is never taken from the client. It is read again from the invite every time,
// so a tampered request cannot send the code to another number.
//
// The page a signed-out visitor sees never carries the full number (audit fix AUTH-01): the
// preview has it with the middle hidden, and the full number is read here, on the server, with
// the service key.
async function invitePhone(token: string): Promise<string | null> {
  const { data } = await supabaseServiceRole().rpc('guardian_invite_phone', { p_token: token });
  return typeof data === 'string' && data ? data : null;
}

export async function requestActivationCode(token: string, _prev: RequestActivationCodeState, formData: FormData): Promise<RequestActivationCodeState> {
  const supabase = await supabaseServer();
  const { data: preview } = await supabase.rpc('get_guardian_invite_preview', { p_token: token }).maybeSingle();
  if (!preview || !preview.valid) return { error: 'This invite link is not valid.', phone: null };
  if (preview.locked) return { error: 'Too many wrong attempts. Try again in 30 minutes.', phone: null };
  const phoneE164 = preview.has_phone ? await invitePhone(token) : null;
  if (!phoneE164) return { error: 'No phone number on file for this invite.', phone: null };

  const phone = toGoTruePhone(phoneE164);

  // Public sign-up is switched off for the whole project (supabase/config.toml and the hosted
  // auth settings), so the code request below can no longer create the account on its own. The
  // login is created here instead, with the service key, and only for the number on a valid,
  // unused invite. It gives nobody access by itself: the guardian still has to type the code
  // sent to that number, and activate_guardian_account() is what links it to their children.
  const admin = supabaseServiceRole();
  const { error: createError } = await admin.auth.admin.createUser({ phone, phone_confirm: true });
  if (createError) {
    const alreadyThere = createError.code === 'phone_exists' || /already (been )?registered/i.test(createError.message);
    if (!alreadyThere) return { error: 'Could not send the code. Try again shortly.', phone: null };
    // A login left half-made by an earlier request (code asked for, never entered) has an
    // unverified number, and the auth service would treat this request as a new sign-up and
    // refuse it. The database marks it ready, for this invite's number only.
    await admin.rpc('prepare_invited_guardian_login', { p_token: token });
  }

  const { error } = await supabase.auth.signInWithOtp({
    phone,
    options: { shouldCreateUser: false, captchaToken: captchaTokenFrom(formData) },
  });
  if (isCaptchaRefusal(error)) return { error: CAPTCHA_MESSAGE, phone: null };
  if (error) return { error: 'Could not send the code. Try again shortly.', phone: null };

  // Whoever holds the link sees where the code went with the middle of the number hidden.
  return { error: null, phone: preview.phone_masked ?? 'the phone number the school has for you' };
}

export type VerifyActivationCodeState = { error: string | null; ok: boolean };

export async function verifyActivationCode(
  token: string,
  _prev: VerifyActivationCodeState,
  formData: FormData,
): Promise<VerifyActivationCodeState> {
  const code = formData.get('code');
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return { error: 'Enter the 6-digit code.', ok: false };

  const supabase = await supabaseServer();

  const { data: preview } = await supabase.rpc('get_guardian_invite_preview', { p_token: token }).maybeSingle();
  if (!preview || !preview.valid || !preview.has_phone) return { error: 'This invite link is not valid.', ok: false };
  if (preview.locked) return { error: 'Too many wrong attempts. Try again in 30 minutes.', ok: false };
  const phoneE164 = await invitePhone(token);
  if (!phoneE164) return { error: 'This invite link is not valid.', ok: false };

  // The phone comes from the invite, never from the client.
  const { error: verifyError } = await supabase.auth.verifyOtp({ phone: toGoTruePhone(phoneE164), token: code, type: 'sms' });
  // Ground truth from this action's own verifyOtp call, written with the service key, which is
  // the only thing that can write it. activate_guardian_account() refuses to link the account
  // unless a right code was recorded here for this parent in the last few minutes.
  await supabaseServiceRole().rpc('register_guardian_otp_attempt', { p_token: token, p_kind: verifyError ? 'verify_failed' : 'verify_succeeded' });
  if (verifyError) return { error: 'Incorrect or expired code.', ok: false };

  const { error: activateError } = await supabase.rpc('activate_guardian_account', { p_token: token });
  if (activateError) return { error: mapActivateError(activateError.message), ok: false };

  // The session verifyOtp() minted was issued before activate_guardian_
  // account() set guardian.auth_user_id, so its JWT still carries the "no
  // tenant" claims — same stale-token gotcha accept_invitation's own
  // action already documents, same fix.
  const { error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError) return { error: 'Account activated, but please sign in again to continue.', ok: false };

  return { error: null, ok: true };
}

// FR-N01 AC3: a claimant who cannot receive the code on the number on file is
// queued for the office — they can never type in a different number.
export async function requestManualReview(token: string): Promise<{ queued: boolean }> {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('request_claim_manual_review', { p_token: token });
  return { queued: data === true };
}
