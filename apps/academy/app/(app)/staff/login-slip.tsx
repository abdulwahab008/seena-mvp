'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { resetStaffPassword } from './actions';
import { Button } from '@/components/ui/button';
import type { LoginSlip } from '@/lib/staff-login';

export function slipText(s: LoginSlip) {
  return `Assalam o Alaikum ${s.name}! Your login for our school's Classora account (${s.role}):\nSign in at: ${s.signInUrl}\nUsername: ${s.username}\nTemporary password: ${s.password}\nYou will choose your own password after signing in.`;
}

const escape = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Prints only the slips, in a window of their own, so the rest of the page stays off the paper. */
export function printSlips(slips: LoginSlip[]) {
  const w = window.open('', '_blank');
  if (!w) return void toast.error('Allow pop-ups to print the slips.');
  const body = slips
    .map(
      (s) =>
        `<div class="slip"><b>${escape(s.name)}</b> · ${escape(s.role)}<br>Sign in at ${escape(s.signInUrl)}<br>Username: <code>${escape(s.username)}</code><br>Temporary password: <code>${escape(s.password)}</code><br><small>You will choose your own password after signing in.</small></div>`,
    )
    .join('');
  w.document.write(
    `<title>Login slips</title><style>body{font:14px sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:12px}.slip{border:1px dashed #888;padding:12px;break-inside:avoid;line-height:1.6}code{font-size:15px}</style>${body}`,
  );
  w.document.close();
  w.print();
}

/** One printable login slip, with Copy and Share on WhatsApp. The password is shown only now. */
export function LoginSlipCard({ slip, actions = true }: { slip: LoginSlip; actions?: boolean }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(slipText(slip));
      toast.success('Login details copied.');
    } catch {
      toast.error('Could not copy. Select the details and copy them yourself.');
    }
  };
  return (
    <div className="break-inside-avoid space-y-1 rounded-md border border-dashed bg-background p-3 text-sm" data-testid="login-slip">
      <p className="font-medium">
        {slip.name} <span className="font-normal text-muted-foreground" data-testid="slip-role">· {slip.role}</span>
      </p>
      <p className="break-all text-xs text-muted-foreground">Sign in at {slip.signInUrl}</p>
      <p>
        Username:{' '}
        <span className="font-mono font-medium" data-testid="slip-username">
          {slip.username}
        </span>
      </p>
      <p>
        Temporary password:{' '}
        <span className="font-mono font-medium" data-testid="slip-password">
          {slip.password}
        </span>
      </p>
      <p className="text-xs text-muted-foreground">You will choose your own password after signing in.</p>
      {actions && (
        <div className="flex flex-wrap gap-2 pt-1 print:hidden">
          <Button type="button" size="sm" variant="outline" onClick={copy}>
            Copy
          </Button>
          <Button asChild size="sm" variant="outline">
            <a href={`https://wa.me/?text=${encodeURIComponent(slipText(slip))}`} target="_blank" rel="noreferrer">
              Share on WhatsApp
            </a>
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => printSlips([slip])}>
            Print
          </Button>
        </div>
      )}
    </div>
  );
}

/** Owner or principal gives a username login a new temporary password, after a second click. */
export function ResetStaffPassword({ staffId }: { staffId: string }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [slip, setSlip] = useState<LoginSlip | null>(null);
  if (slip) return <LoginSlipCard slip={slip} />;
  const reset = () =>
    startTransition(async () => {
      const r = await resetStaffPassword(staffId);
      if (r.error || !r.slip) return void toast.error(r.error ?? 'Could not reset the password.');
      setSlip(r.slip);
    });
  return confirming ? (
    <div className="flex flex-wrap items-center gap-2" data-testid="reset-password">
      <span>Their current password stops working. Reset it?</span>
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={reset}>
        {pending ? 'Resetting…' : 'Yes, reset'}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  ) : (
    <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)} data-testid="reset-password">
      Reset password
    </Button>
  );
}
