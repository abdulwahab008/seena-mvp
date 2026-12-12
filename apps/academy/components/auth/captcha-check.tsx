'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CAPTCHA_FIELD, CAPTCHA_SCRIPT, type CaptchaProvider, type CaptchaSettings } from '@/lib/auth/captcha';

/**
 * The provider's "are you a person" check on a sign-in form, when the school's deployment has
 * switched it on (lib/auth/captcha.ts). With no settings it draws nothing and asks for nothing.
 *
 *   const captcha = useCaptcha(settings);
 *   ...
 *   if (!captcha.ready) return setServerError(captcha.message);
 *   captcha.addTo(fd);                 // sends the token as `captchaToken`
 *   const result = await signIn(...);
 *   captcha.reset();                   // a token is good for one try only
 *   ...
 *   {captcha.widget}
 *
 * Turnstile and hCaptcha draw their check the same way: `render(element, { sitekey, callback })`
 * gives a widget id, and `reset(id)` asks for a fresh token.
 */

type WidgetApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string | number;
  reset: (id?: string | number) => void;
  remove?: (id?: string | number) => void;
};

declare global {
  interface Window {
    turnstile?: WidgetApi;
    hcaptcha?: WidgetApi;
  }
}

const apiOf = (provider: CaptchaProvider): WidgetApi | undefined => (provider === 'turnstile' ? window.turnstile : window.hcaptcha);

/** One script per page, however many forms ask for it. */
function loadScript(provider: CaptchaProvider): Promise<void> {
  if (apiOf(provider)) return Promise.resolve();
  const src = CAPTCHA_SCRIPT[provider];
  let script = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
  if (!script) {
    script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }
  const el = script;
  return new Promise((resolve, reject) => {
    el.addEventListener('load', () => resolve(), { once: true });
    el.addEventListener('error', () => reject(new Error('captcha script did not load')), { once: true });
  });
}

export const CAPTCHA_PENDING_MESSAGE = 'Complete the check that you are a person first.';
const CAPTCHA_UNAVAILABLE = 'The check that you are a person could not be loaded. Check your connection and reload the page.';

export function useCaptcha(settings: CaptchaSettings | null | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | number | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!settings || !box.current) return;
    let gone = false;
    const el = box.current;
    loadScript(settings.provider)
      .then(() => {
        const api = apiOf(settings.provider);
        if (gone || !api) return;
        widgetId.current = api.render(el, {
          sitekey: settings.siteKey,
          callback: (value: string) => setToken(value),
          'expired-callback': () => setToken(null),
          'error-callback': () => setToken(null),
        });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      const api = apiOf(settings.provider);
      if (api?.remove && widgetId.current !== null) api.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [settings]);

  const reset = useCallback(() => {
    if (!settings) return;
    setToken(null);
    const api = apiOf(settings.provider);
    if (api && widgetId.current !== null) api.reset(widgetId.current);
  }, [settings]);

  const addTo = useCallback((fd: FormData) => {
    if (token) fd.set(CAPTCHA_FIELD, token);
  }, [token]);

  return {
    /** True when the form may be sent: the check is off, or it has passed. */
    ready: !settings || token !== null,
    message: failed ? CAPTCHA_UNAVAILABLE : CAPTCHA_PENDING_MESSAGE,
    addTo,
    reset,
    widget: settings ? <div ref={box} className="min-h-[65px]" data-testid="captcha-check" data-provider={settings.provider} /> : null,
  };
}
