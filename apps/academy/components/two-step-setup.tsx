'use client';

import NextImage from 'next/image';
import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { confirmTwoStepSetup, startTwoStepSetup } from '@/app/login/two-step/actions';

/**
 * Setting up two-step sign-in: scan a QR code with an authenticator app, then type the first code.
 * Used on the Profile page (a person's own choice) and on the screen a required person lands on.
 */
export function TwoStepSetup({ onDone, startLabel = 'Set up two-step sign-in' }: { onDone: () => void; startLabel?: string }) {
  const [setup, setSetup] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const start = () => {
    setError(null);
    startTransition(async () => {
      const result = await startTwoStepSetup();
      if (result.error || !result.factorId || !result.qr || !result.secret) return setError(result.error ?? 'Could not start the set-up. Try again.');
      setSetup({ factorId: result.factorId, qr: result.qr, secret: result.secret });
    });
  };

  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    setError(null);
    startTransition(async () => {
      const result = await confirmTwoStepSetup(setup.factorId, code);
      if (!result.ok) {
        setError(result.error);
        setCode('');
        return;
      }
      onDone();
    });
  };

  if (!setup) {
    return (
      <div className="space-y-3">
        {error && (
          <Alert variant="destructive">
            <p>{error}</p>
          </Alert>
        )}
        <Button type="button" onClick={start} disabled={pending} data-testid="two-step-start">
          {pending ? 'Starting…' : startLabel}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="space-y-4" noValidate data-testid="two-step-setup">
      <ol className="list-decimal space-y-3 ps-5 text-sm">
        <li>
          Install an authenticator app on your phone if you do not have one (Google Authenticator and Microsoft Authenticator are both free).
        </li>
        <li>
          In the app, add an account and scan this code.
          {/* The code is drawn by the sign-in service and handed over as a picture. */}
          <NextImage unoptimized src={setup.qr} alt="QR code to scan with your authenticator app" width={176} height={176} className="mt-2 rounded-md border bg-card p-2" />
          <span className="mt-2 block text-muted-foreground">
            Cannot scan? Type this key into the app instead:{' '}
            <code className="break-all font-mono text-foreground" data-testid="two-step-secret">
              {setup.secret}
            </code>
          </span>
        </li>
        <li>Type the 6-digit code the app now shows.</li>
      </ol>
      <div className="space-y-2">
        <Label htmlFor="two-step-setup-code">6-digit code</Label>
        <Input
          id="two-step-setup-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="max-w-40 text-center text-lg tracking-widest"
        />
      </div>
      {error && (
        <Alert variant="destructive" data-testid="two-step-setup-error">
          <p>{error}</p>
        </Alert>
      )}
      <Button type="submit" disabled={pending || code.trim().length < 6}>
        {pending ? 'Checking…' : 'Turn on two-step sign-in'}
      </Button>
    </form>
  );
}
