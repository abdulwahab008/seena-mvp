'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import type { LoginSlip } from '@/lib/staff-login';
import { LoginSlipCard, printSlips } from '../../staff/login-slip';
import { createTeacherLogins } from './actions';

export function CreateTeacherLogins({ count }: { count: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [slips, setSlips] = useState<LoginSlip[]>([]);

  const run = () =>
    startTransition(async () => {
      const r = await createTeacherLogins();
      setConfirming(false);
      if (r.error) return void toast.error(r.error);
      setSlips(r.slips);
      if (r.failed.length) toast.error(`No login for ${r.failed.join(', ')}.`);
      else toast.success(`${r.slips.length} logins created.`);
      router.refresh();
    });

  return (
    <>
      {count > 0 && (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="teachers-without-login">
          <p>
            {count === 1 ? '1 teacher has' : `${count} teachers have`} no login yet, so they can&apos;t be given subjects or a class.{' '}
            <Link href="/staff/logins" className="font-medium underline">
              Give them one by one
            </Link>{' '}
            or all at once:
          </p>
          <Button size="sm" onClick={() => setConfirming(true)} data-testid="create-teacher-logins">
            Create logins for all {count}
          </Button>
        </div>
      )}
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Create logins for ${count} ${count === 1 ? 'teacher' : 'teachers'}?`}
        description="Each gets a username and a temporary password on a slip, shown once. Anyone without a role becomes a Subject Teacher."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button onClick={run} disabled={pending} data-testid="confirm-teacher-logins">
            {pending ? 'Creating…' : 'Create logins'}
          </Button>
        </div>
      </Modal>
      {slips.length > 0 && (
        <div className="space-y-2 rounded-md border bg-card p-3 text-sm" data-testid="teacher-login-slips">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium">Login slips ({slips.length}). The passwords are shown only now, so print or share them before leaving.</p>
            <Button size="sm" variant="outline" onClick={() => printSlips(slips)}>
              Print all slips
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {slips.map((s) => (
              <LoginSlipCard key={s.username} slip={s} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}
