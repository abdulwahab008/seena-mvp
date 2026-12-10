'use client';

import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { verifyTwoStep } from './actions';

/** The second step of a sign-in: one field, six digits. */
export function TwoStepCodeForm({ redirectTo }: { redirectTo: string }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await verifyTwoStep(code);
      if (!result.ok) {
        setError(result.error);
        setCode('');
        return;
      }
      // A full load, so every part of the next page is built with the finished session.
      window.location.assign(redirectTo);
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="two-step-form">
      <div className="space-y-2">
        <Label htmlFor="two-step-code">6-digit code</Label>
        <Input
          id="two-step-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={7}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="text-center text-lg tracking-widest"
        />
      </div>
      {error && (
        <Alert variant="destructive" data-testid="two-step-error">
          <p>{error}</p>
        </Alert>
      )}
      <Button type="submit" disabled={pending || code.trim().length < 6} className="w-full">
        {pending ? 'Checking…' : 'Continue'}
      </Button>
    </form>
  );
}
