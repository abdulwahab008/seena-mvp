/**
 * The optional "are you a person" check on the sign-in screens (audit SEC-11).
 *
 * Why it exists: the auth service's own lockout hooks, which stop password guesses sent straight
 * to it, are offered on Supabase's Team and Enterprise plans only. On Free or Pro the answer is the
 * auth service's CAPTCHA protection: once it is switched on, the auth service refuses a password
 * sign-in, a one-time code or a sign-up that does not carry a token from the CAPTCHA provider, so a
 * script calling it directly is stopped there too.
 *
 * Switching it on takes both halves (docs/sign-in-security.md, "A check against sign-in scripts"):
 *   1. the auth service: Authentication → Attack Protection → CAPTCHA, with the provider and its
 *      secret key (locally: [auth.captcha] in supabase/config.toml);
 *   2. this app: CAPTCHA_PROVIDER (turnstile or hcaptcha) and CAPTCHA_SITE_KEY in the server's
 *      environment. They are read when a page is drawn, so no rebuild is needed.
 * With only the first, nobody can sign in (the forms send no token); with only the second, the
 * forms show a check the auth service does not ask for, which does no harm.
 */

export type CaptchaProvider = 'turnstile' | 'hcaptcha';
export type CaptchaSettings = { provider: CaptchaProvider; siteKey: string };

/** The settings from the environment, or null when the check is off (the default). */
export function captchaSettings(env: Record<string, string | undefined> = process.env): CaptchaSettings | null {
  const provider = env.CAPTCHA_PROVIDER?.trim().toLowerCase();
  const siteKey = env.CAPTCHA_SITE_KEY?.trim();
  if (!siteKey || (provider !== 'turnstile' && provider !== 'hcaptcha')) return null;
  return { provider, siteKey };
}

/** The script that draws the provider's check, loaded only on the screens that show it. */
export const CAPTCHA_SCRIPT: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  hcaptcha: 'https://js.hcaptcha.com/1/api.js?render=explicit',
};

/** The addresses the provider's check loads from, frames and talks to (for the content security policy). */
export const CAPTCHA_ORIGINS: Record<CaptchaProvider, string[]> = {
  turnstile: ['https://challenges.cloudflare.com'],
  hcaptcha: ['https://hcaptcha.com', 'https://*.hcaptcha.com'],
};

/**
 * The pages that show the check: only these let the provider's script and frame in. Every other
 * page keeps its policy as it was (no frames at all).
 */
export function isCaptchaPage(pathname: string): boolean {
  return (
    pathname === '/login' ||
    pathname === '/login/otp' ||
    pathname.startsWith('/accept-invite/') ||
    pathname.startsWith('/guardian/activate/')
  );
}

/** The form field the sign-in forms send the token in. */
export const CAPTCHA_FIELD = 'captchaToken';

/** The token a form sent, for the auth call's `options.captchaToken` (undefined when there is none). */
export function captchaTokenFrom(formData: FormData): string | undefined {
  const value = formData.get(CAPTCHA_FIELD);
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : undefined;
}

/** True when the auth service refused the call because the check was missing or did not pass. */
export function isCaptchaRefusal(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'captcha_failed' || /captcha/i.test(error.message ?? '');
}

/** What the person is told when the check was missing, ran out or did not pass. */
export const CAPTCHA_MESSAGE = 'Complete the check that you are a person, then try again.';
