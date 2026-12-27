import { describe, expect, it } from 'vitest';
import { captchaSettings, captchaTokenFrom, isCaptchaPage, isCaptchaRefusal, CAPTCHA_FIELD } from './captcha';
import { contentSecurityPolicy } from '@/lib/security-headers';

// Audit SEC-11: on a plan without the auth service's lockout hooks, its CAPTCHA protection stops
// sign-in scripts. The app's half: show the provider's check and send its token with each sign-in.

describe('captchaSettings', () => {
  it('is off unless both the provider and the site key are set', () => {
    expect(captchaSettings({})).toBeNull();
    expect(captchaSettings({ CAPTCHA_PROVIDER: 'turnstile' })).toBeNull();
    expect(captchaSettings({ CAPTCHA_SITE_KEY: 'key' })).toBeNull();
    expect(captchaSettings({ CAPTCHA_PROVIDER: 'recaptcha', CAPTCHA_SITE_KEY: 'key' })).toBeNull();
  });

  it('reads turnstile or hcaptcha, in any letter case', () => {
    expect(captchaSettings({ CAPTCHA_PROVIDER: ' Turnstile ', CAPTCHA_SITE_KEY: ' 0x4AAA ' })).toEqual({ provider: 'turnstile', siteKey: '0x4AAA' });
    expect(captchaSettings({ CAPTCHA_PROVIDER: 'hcaptcha', CAPTCHA_SITE_KEY: 'abc' })).toEqual({ provider: 'hcaptcha', siteKey: 'abc' });
  });
});

describe('captchaTokenFrom', () => {
  it('takes the token the form sent, and nothing else', () => {
    const fd = new FormData();
    expect(captchaTokenFrom(fd)).toBeUndefined();
    fd.set(CAPTCHA_FIELD, '');
    expect(captchaTokenFrom(fd)).toBeUndefined();
    fd.set(CAPTCHA_FIELD, 'tok-123');
    expect(captchaTokenFrom(fd)).toBe('tok-123');
    fd.set(CAPTCHA_FIELD, 'x'.repeat(5000));
    expect(captchaTokenFrom(fd)).toBeUndefined();
  });
});

describe('isCaptchaRefusal', () => {
  it("knows the auth service's refusal for a missing or failed check", () => {
    expect(isCaptchaRefusal({ code: 'captcha_failed', message: 'captcha protection: request disallowed (no-captcha-token)' })).toBe(true);
    expect(isCaptchaRefusal({ message: 'captcha verification process failed' })).toBe(true);
    expect(isCaptchaRefusal({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe(false);
    expect(isCaptchaRefusal(null)).toBe(false);
  });
});

describe('isCaptchaPage', () => {
  it('is the four screens that sign someone in, and no other page', () => {
    for (const path of ['/login', '/login/otp', '/accept-invite/abc', '/guardian/activate/abc']) expect(isCaptchaPage(path)).toBe(true);
    for (const path of ['/', '/forgot-password', '/login/two-step', '/portal/home', '/dashboard', '/accept-invite', '/loginx']) expect(isCaptchaPage(path)).toBe(false);
  });
});

describe('the content security policy with the check switched on', () => {
  const directive = (policy: string, name: string) => policy.split('; ').find((d) => d.startsWith(`${name} `))?.split(' ').slice(1) ?? [];

  it("lets the provider's script, frame and calls in, and nothing more", () => {
    const off = contentSecurityPolicy('n');
    const on = contentSecurityPolicy('n', { captcha: 'turnstile' });
    expect(directive(off, 'frame-src')).toEqual(["'none'"]);
    expect(directive(on, 'frame-src')).toEqual(['https://challenges.cloudflare.com']);
    expect(directive(on, 'script-src')).toContain('https://challenges.cloudflare.com');
    expect(directive(on, 'connect-src')).toContain('https://challenges.cloudflare.com');
    expect(directive(on, 'frame-ancestors')).toEqual(["'none'"]);
    const h = contentSecurityPolicy('n', { captcha: 'hcaptcha' });
    expect(directive(h, 'frame-src')).toEqual(['https://hcaptcha.com', 'https://*.hcaptcha.com']);
    expect(directive(h, 'style-src')).toContain('https://*.hcaptcha.com');
  });
});
