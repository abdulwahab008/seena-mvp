import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useCaptcha } from './captcha-check';
import { CAPTCHA_SCRIPT, type CaptchaSettings } from '@/lib/auth/captcha';

// Audit SEC-11: the sign-in forms draw the provider's check when it is switched on, wait for its
// token, send it, and ask for a fresh one after each try.

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  delete window.turnstile;
});

let captcha: ReturnType<typeof useCaptcha>;
function Probe({ settings }: { settings: CaptchaSettings | null }) {
  captcha = useCaptcha(settings);
  return <div>{captcha.widget}</div>;
}
function mount(settings: CaptchaSettings | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Probe settings={settings} />));
}

describe('useCaptcha', () => {
  it('draws nothing and asks for nothing when the check is off', () => {
    mount(null);
    expect(document.querySelector('[data-testid="captcha-check"]')).toBeNull();
    expect(document.head.querySelector('script')).toBeNull();
    expect(captcha.ready).toBe(true);
    const fd = new FormData();
    captcha.addTo(fd);
    expect(fd.has('captchaToken')).toBe(false);
  });

  it("loads the provider's script, holds the form until the check passes, sends the token and resets after a try", async () => {
    mount({ provider: 'turnstile', siteKey: 'site-key' });
    const script = document.head.querySelector('script');
    expect(script?.getAttribute('src')).toBe(CAPTCHA_SCRIPT.turnstile);
    expect(captcha.ready).toBe(false);

    let pass: ((token: string) => void) | null = null;
    const render = vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
      pass = opts.callback as (token: string) => void;
      expect(opts.sitekey).toBe('site-key');
      return 'widget-1';
    });
    const reset = vi.fn();
    window.turnstile = { render, reset };
    await act(async () => {
      script!.dispatchEvent(new Event('load'));
      await Promise.resolve();
    });
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]![0]).toBe(document.querySelector('[data-testid="captcha-check"]'));

    act(() => pass!('token-abc'));
    expect(captcha.ready).toBe(true);
    const fd = new FormData();
    captcha.addTo(fd);
    expect(fd.get('captchaToken')).toBe('token-abc');

    act(() => captcha.reset());
    expect(reset).toHaveBeenCalledWith('widget-1');
    expect(captcha.ready).toBe(false);
  });

  it('says so when the script cannot be loaded', async () => {
    mount({ provider: 'hcaptcha', siteKey: 'k' });
    const script = document.head.querySelector('script');
    expect(script?.getAttribute('src')).toBe(CAPTCHA_SCRIPT.hcaptcha);
    await act(async () => {
      script!.dispatchEvent(new Event('error'));
      await Promise.resolve();
    });
    expect(captcha.ready).toBe(false);
    expect(captcha.message).toMatch(/could not be loaded/);
  });
});
