/**
 * Two-step sign-in: a password (or a texted code) first, then a code from an authenticator app.
 *
 * The sign-in service says how far a session has got: its token carries aal 'aal2' once a code has
 * been accepted. The database adds two_step_pending to a token that should have a second step and
 * has not taken it (public.custom_access_token_hook), and answers such a session as it would a
 * stranger. This file is the app's reading of the same facts, kept free of server-only imports so
 * the middleware can use it.
 */

/** The roles a school's "require two-step sign-in" rule covers. Mirrors app.two_step_roles(). */
export const TWO_STEP_ROLES = ['super_admin', 'owner', 'principal', 'accountant', 'hr_manager'] as const;

export const TWO_STEP_PATH = '/login/two-step';
export const TWO_STEP_SETUP_PATH = '/login/two-step/setup';

/** The lockout ledger's key for one account's second step. Mirrors hook_mfa_verification_attempt(). */
export const twoStepLedgerKey = (userId: string) => `two-step:${userId}`;

export const TWO_STEP_LOCKED = 'Too many wrong codes. Try again in 15 minutes.';

/**
 * The claims inside an access token. Not a check of the signature: call it only on the token of a
 * session the sign-in service has just confirmed (supabase.auth.getUser() in the same request).
 */
export function tokenClaims(accessToken: string | null | undefined): Record<string, unknown> {
  const payload = accessToken?.split('.')[1];
  if (!payload) return {};
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export type SignInStep = 'done' | 'code' | 'setup';

/**
 * What the session still owes before it may go anywhere:
 *   'code'  it has an authenticator set up and has not typed a code in this session;
 *   'setup' a second step is required of it and it has none set up yet;
 *   'done'  nothing.
 */
export function pendingStep(claims: Record<string, unknown>, factors: readonly { status?: string }[] | null | undefined): SignInStep {
  if (claims.aal === 'aal2') return 'done';
  if ((factors ?? []).some((f) => f.status === 'verified')) return 'code';
  return claims.two_step_pending === true ? 'setup' : 'done';
}

export const stepPath = (step: SignInStep) => (step === 'code' ? TWO_STEP_PATH : step === 'setup' ? TWO_STEP_SETUP_PATH : null);

/** Six digits, with the spaces some authenticator apps show taken out. */
export function cleanCode(input: unknown): string | null {
  const digits = String(input ?? '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}
