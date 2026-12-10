'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { BRAND_NAME } from '@/components/brand';
import { TWO_STEP_LOCKED, cleanCode, tokenClaims, twoStepLedgerKey } from '@/lib/auth/two-step';

export type TwoStepResult = { error: string | null; ok: boolean };
export type TwoStepSetup = { error: string | null; factorId?: string; qr?: string; secret?: string };

const WRONG_CODE = 'That code did not match. Type the newest code your app shows, and check that your phone’s clock is right.';
const SIGNED_OUT = 'Your session has ended. Sign in again.';
const fail = (error: string): TwoStepResult => ({ error, ok: false });

/**
 * Checks one code and writes the attempt in the lockout ledger: ten wrong codes in 15 minutes lock the
 * second step for this account. The sign-in service keeps the same count when its hook is on
 * (hook_mfa_verification_attempt), and register_login_attempt() then drops the app's copy.
 */
async function checkCode(supabase: SupabaseClient, userId: string, factorId: string, code: string): Promise<string | null> {
  const key = twoStepLedgerKey(userId);
  const { data: locked } = await supabase.rpc('is_login_locked', { p_identifier: key });
  if (locked) return TWO_STEP_LOCKED;
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  // Written with the service key so the outcome is this action's own, not something a caller can claim.
  await supabaseServiceRole().rpc('register_login_attempt', { p_identifier: key, p_succeeded: !error });
  if (!error) return null;
  return error.status === 429 ? TWO_STEP_LOCKED : WRONG_CODE;
}

/** The second step of a sign-in: the code from the authenticator app already set up on this account. */
export async function verifyTwoStep(input: string): Promise<TwoStepResult> {
  const code = cleanCode(input);
  if (!code) return fail('Type the 6-digit code from your authenticator app.');
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(SIGNED_OUT);
  const factor = (user.factors ?? []).find((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (!factor) return fail('Two-step sign-in is not set up on this account.');
  const error = await checkCode(supabase, user.id, factor.id, code);
  return error ? fail(error) : { error: null, ok: true };
}

/**
 * Starts set-up: the sign-in service makes a new secret, shown once as a QR code and as text. Nothing
 * changes on the account until confirmTwoStepSetup() has seen a code made from it.
 */
export async function startTwoStepSetup(): Promise<TwoStepSetup> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: SIGNED_OUT };
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const role = tokenClaims(session?.access_token).app_role;
  if (role === 'parent' || role === 'student') return { error: 'Two-step sign-in is for staff accounts.' };
  if ((user.factors ?? []).some((f) => f.status === 'verified')) return { error: 'Two-step sign-in is already on for this account.' };

  // A set-up that was started and abandoned leaves an unfinished entry behind; clear those first.
  for (const stale of user.factors ?? []) await supabase.auth.mfa.unenroll({ factorId: stale.id });

  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app', issuer: BRAND_NAME });
  if (error || !data) return { error: 'Could not start the set-up. Try again.' };
  return { error: null, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Finishes set-up with the first code. From here on, this account's sign-in has two steps. */
export async function confirmTwoStepSetup(factorId: string, input: string): Promise<TwoStepResult> {
  const code = cleanCode(input);
  if (!code) return fail('Type the 6-digit code your app shows.');
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(SIGNED_OUT);
  if (!(user.factors ?? []).some((f) => f.id === factorId && f.status !== 'verified')) return fail('This set-up has expired. Start again.');
  const error = await checkCode(supabase, user.id, factorId, code);
  return error ? fail(error) : { error: null, ok: true };
}

/** Turns two-step sign-in off. Asks for a code first, so an unattended screen cannot do it. */
export async function turnOffTwoStep(input: string): Promise<TwoStepResult> {
  const code = cleanCode(input);
  if (!code) return fail('Type the 6-digit code from your authenticator app.');
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(SIGNED_OUT);
  const factors = (user.factors ?? []).filter((f) => f.status === 'verified');
  if (factors.length === 0) return fail('Two-step sign-in is already off.');
  const { data: required } = await supabase.rpc('my_two_step_required');
  if (required) return fail('Two-step sign-in is required for your role, so it cannot be turned off.');

  const error = await checkCode(supabase, user.id, factors[0]!.id, code);
  if (error) return fail(error);
  for (const factor of factors) {
    const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (removeError) return fail('Could not turn it off. Try again.');
  }
  await supabase.auth.refreshSession();
  return { error: null, ok: true };
}
