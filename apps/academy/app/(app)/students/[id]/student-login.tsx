'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import type { LoginSlip } from '@/lib/staff-login';
import { LoginSlipCard } from '../../staff/login-slip';
import { createStudentLogin } from './student-login-actions';

export function StudentLogin({ studentId, username, active, enrolled }: { studentId: string; username: string | null; active: boolean; enrolled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [slip, setSlip] = useState<LoginSlip | null>(null);

  if (slip) {
    return (
      <div className="max-w-md space-y-2">
        <p className="text-sm text-muted-foreground">Print or copy this now. The password is not shown again.</p>
        <LoginSlipCard slip={slip} />
      </div>
    );
  }
  if (username) {
    return (
      <p className="text-sm" data-testid="student-login-name">
        Signs in as <span className="font-mono font-medium">{username}</span>
        {!active && ' (turned off)'}. To reset the password, open{' '}
        <Link href="/users" className="text-primary underline">
          User accounts
        </Link>
        .
      </p>
    );
  }
  if (!enrolled) return <p className="text-sm text-muted-foreground">Put the student in a class first, then create their login here.</p>;

  const create = () =>
    startTransition(async () => {
      const r = await createStudentLogin(studentId);
      if (r.error || !r.slip) return void toast.error(r.error ?? 'Could not create the login.');
      setSlip(r.slip);
    });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" onClick={create} disabled={pending} data-testid="create-student-login">
        {pending ? 'Creating…' : 'Create login'}
      </Button>
      <p className="text-sm text-muted-foreground">Gives you a username and a temporary password for the student.</p>
    </div>
  );
}
