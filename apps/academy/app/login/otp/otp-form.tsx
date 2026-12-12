'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { requestOtp, verifyOtpCode } from './actions';
import { otpPhoneSchema, otpCodeSchema, type OtpPhoneInput, type OtpCodeInput } from '@/lib/validation/accounts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCaptcha } from '@/components/auth/captcha-check';
import type { CaptchaSettings } from '@/lib/auth/captcha';

export function OtpForm({ captchaSettings }: { captchaSettings?: CaptchaSettings | null }) {
  const router = useRouter();
  const captcha = useCaptcha(captchaSettings);
  const [phone, setPhone] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const phoneForm = useForm<OtpPhoneInput>({ resolver: zodResolver(otpPhoneSchema) });
  const codeForm = useForm<OtpCodeInput>({ resolver: zodResolver(otpCodeSchema) });

  const onRequestOtp = phoneForm.handleSubmit((values) => {
    setServerError(null);
    if (!captcha.ready) return setServerError(captcha.message);
    const fd = new FormData();
    fd.set('phone', values.phone);
    captcha.addTo(fd);
    startTransition(async () => {
      const result = await requestOtp({ error: null, phone: null }, fd);
      captcha.reset();
      if (result.error || !result.phone) {
        setServerError(result.error ?? 'Could not send the code.');
        return;
      }
      setPhone(result.phone);
    });
  });

  const onVerify = codeForm.handleSubmit((values) => {
    setServerError(null);
    const fd = new FormData();
    fd.set('phone', phone ?? '');
    fd.set('code', values.code);
    startTransition(async () => {
      const result = await verifyOtpCode({ error: null, ok: false }, fd);
      if (result.error) {
        setServerError(result.error);
        return;
      }
      router.push('/dashboard');
      router.refresh();
    });
  });

  if (!phone) {
    return (
      <form onSubmit={onRequestOtp} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="phone">Mobile number</Label>
          <Input id="phone" type="tel" placeholder="03001234567" autoComplete="tel" {...phoneForm.register('phone')} />
          <p className="text-xs text-muted-foreground">Outside Pakistan? Start with + and your country code, e.g. +971 50 1234567.</p>
          {phoneForm.formState.errors.phone && (
            <p className="text-sm text-destructive">{phoneForm.formState.errors.phone.message}</p>
          )}
        </div>
        {captcha.widget}
        {serverError && (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        )}
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? 'Sending…' : 'Send code'}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={onVerify} className="space-y-4" noValidate>
      <p className="text-sm text-muted-foreground" data-testid="otp-sent-note">
        If {phone} is registered with a school, a 6-digit code is on its way by SMS.
      </p>
      <div className="space-y-2">
        <Label htmlFor="code">6-digit code</Label>
        <Input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" {...codeForm.register('code')} />
        {codeForm.formState.errors.code && (
          <p className="text-sm text-destructive">{codeForm.formState.errors.code.message}</p>
        )}
      </div>
      {serverError && (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? 'Verifying…' : 'Verify and sign in'}
      </Button>
      <button
        type="button"
        onClick={() => {
          setPhone(null);
          setServerError(null);
          codeForm.reset();
        }}
        className="w-full text-sm text-muted-foreground underline"
      >
        Use a different number
      </button>
    </form>
  );
}
