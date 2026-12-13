'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { roleLabel } from '@/lib/staff-roles';
import { TWO_STEP_ROLES } from '@/lib/auth/two-step';
import { setTwoStepRequired } from './actions';

/** The school's rule on two-step sign-in, and the switch for the people who may change it. */
export function TwoStepRule({ required, canChange }: { required: boolean; canChange: boolean }) {
  const [pending, startTransition] = useTransition();
  const who = TWO_STEP_ROLES.map((r) => roleLabel(r).replace(/ \(.*\)$/, '')).join(', ');

  const change = () => {
    if (!required && !window.confirm(`Require two-step sign-in for: ${who}? Each of them will be asked to set it up with an authenticator app the next time they sign in (within 15 minutes if they are signed in now).`)) return;
    startTransition(async () => {
      const r = await setTwoStepRequired(!required);
      if (r.error) return void toast.error(r.error);
      toast.success(required ? 'Two-step sign-in is now each person’s own choice.' : 'Two-step sign-in is now required for those roles.');
    });
  };

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-4 text-sm" data-testid="two-step-rule">
      <div className="flex min-w-0 items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div>
          <p className="font-medium">
            Two-step sign-in{' '}
            <Badge variant={required ? 'success' : 'outline'} data-testid="two-step-rule-state">
              {required ? 'Required' : 'Optional'}
            </Badge>
          </p>
          <p className="text-muted-foreground">
            {required ? `Required for: ${who}.` : `Anyone on staff can turn it on from their Profile. You can require it for: ${who}.`}
          </p>
        </div>
      </div>
      {canChange && (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={change} data-testid="two-step-rule-toggle">
          {required ? 'Make it optional' : 'Require it'}
        </Button>
      )}
    </div>
  );
}
