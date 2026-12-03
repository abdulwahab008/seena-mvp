'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { getInvitationLink, inviteStaffLogin } from './actions';
import { STAFF_ROLE_OPTIONS, STAFF_ROLES } from '@/lib/staff-roles';
import type { InviteDelivery } from '@/lib/staff-invite';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InviteLinkPanel } from './invite-link-panel';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  role: z.enum(STAFF_ROLES, { message: 'Choose their role' }),
});
type Values = z.infer<typeof schema>;
type Role = Values['role'];

export type PendingInvite = { id: string; email: string };

/**
 * Gives a staff member who has no login one: an invitation by email, tied to their record so it links
 * itself when they accept. A pending invitation can be re-shared instead.
 */
export function GiveLoginForm({ staffId, defaultRole, pending: pendingInvite, compact = false }: { staffId: string; defaultRole?: string | null; pending?: PendingInvite | null; compact?: boolean }) {
  const knownRole = (STAFF_ROLES as readonly string[]).includes(defaultRole ?? '') ? (defaultRole as Role) : null;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState<{ email: string; delivery: InviteDelivery } | null>(null);
  const [again, setAgain] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', role: (knownRole ?? '') as Role } });

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const r = await inviteStaffLogin({ ...v, staffId });
      if (r.error) return void toast.error(r.error);
      toast.success(r.delivery?.emailed ? `Invitation emailed to ${v.email}.` : `Invitation created for ${v.email}.`);
      if (r.delivery) setSent({ email: v.email, delivery: r.delivery });
      setAgain(false);
      router.refresh();
    }),
  );

  const showLink = (invite: PendingInvite) =>
    startTransition(async () => {
      const r = await getInvitationLink(invite.id);
      if (r.error || !r.delivery) return void toast.error(r.error ?? 'Could not get the link.');
      setSent({ email: invite.email, delivery: r.delivery });
    });

  if (sent) return <InviteLinkPanel email={sent.email} delivery={sent.delivery} />;

  if (pendingInvite && !again) {
    return (
      <div className="space-y-2 text-sm" data-testid="pending-login">
        <p>
          Invitation sent to <span className="font-medium">{pendingInvite.email}</span>. They appear as a teacher once they accept it.
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => showLink(pendingInvite)}>
            Copy the link again
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAgain(true)}>
            Use a different email
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className={compact ? 'flex flex-wrap items-end gap-2' : 'space-y-3'} noValidate data-testid="give-login-form">
      <div className="min-w-48 flex-1 space-y-1">
        <Label htmlFor={`gl-email-${staffId}`}>Their email</Label>
        <Input id={`gl-email-${staffId}`} type="email" placeholder="teacher@gmail.com" {...register('email')} />
        {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`gl-role-${staffId}`}>Role</Label>
        <select id={`gl-role-${staffId}`} className="h-10 w-full rounded-md border bg-background px-2 text-sm" {...register('role')}>
          {!knownRole && <option value="">Choose their role</option>}
          {STAFF_ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {errors.role && <p className="text-xs text-destructive">{errors.role.message}</p>}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? 'Sending…' : 'Send login invitation'}
      </Button>
    </form>
  );
}
