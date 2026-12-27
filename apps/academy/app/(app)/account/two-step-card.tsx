'use client';

import { useState, useTransition } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TwoStepSetup } from '@/components/two-step-setup';
import { turnOffTwoStep } from '@/app/login/two-step/actions';

/** A person's own two-step sign-in: on or off, and the way to change it. */
export function TwoStepCard({ enabled, required }: { enabled: boolean; required: boolean }) {
  const [turningOff, setTurningOff] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // A full load after a change: the session itself has changed, not just this card.
  const reload = () => window.location.reload();

  const turnOff = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await turnOffTwoStep(code);
      if (!result.ok) {
        setError(result.error);
        setCode('');
        return;
      }
      reload();
    });
  };

  return (
    <Card className="lg:col-span-2" data-testid="two-step-card">
      <CardHeader className="flex flex-row items-center justify-between gap-3 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
          Two-step sign-in
        </CardTitle>
        <Badge variant={enabled ? 'success' : 'outline'} data-testid="two-step-state">
          {enabled ? 'On' : 'Off'}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          {enabled
            ? 'Signing in asks for your password and then a 6-digit code from the authenticator app on your phone.'
            : 'Add a second step to your sign-in: after your password, a 6-digit code from an app on your phone. Someone who learns your password still cannot get in.'}
          {required && ' Your school requires it for your role.'}
        </p>
        {!enabled && <TwoStepSetup onDone={reload} />}
        {enabled && !required && !turningOff && (
          <Button type="button" variant="outline" size="sm" onClick={() => setTurningOff(true)} data-testid="two-step-turn-off">
            Turn off
          </Button>
        )}
        {enabled && !required && turningOff && (
          <form onSubmit={turnOff} className="space-y-3" noValidate>
            <div className="space-y-2">
              <Label htmlFor="two-step-off-code">Type a code from your app to turn it off</Label>
              <Input
                id="two-step-off-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="max-w-40 text-center text-lg tracking-widest"
              />
            </div>
            {error && (
              <Alert variant="destructive">
                <p>{error}</p>
              </Alert>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" size="sm" disabled={pending || code.trim().length < 6}>
                {pending ? 'Turning off…' : 'Turn off two-step sign-in'}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setTurningOff(false)}>
                Keep it on
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
