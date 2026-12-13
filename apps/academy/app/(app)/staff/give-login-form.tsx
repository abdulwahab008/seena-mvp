'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { createStaffLogin, getInvitationLink, inviteStaffLogin } from './actions';
import { STAFF_ROLES, rolesToGrant } from '@/lib/staff-roles';
import type { InviteDelivery } from '@/lib/staff-invite';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InviteLinkPanel } from './invite-link-panel';
import { LoginSlipCard } from './login-slip';
import type { LoginSlip } from '@/lib/staff-login';

const schema = z
  .object({
    mode: z.enum(['username', 'email']),
    email: z.string().trim(),
    username: z.string().trim().toLowerCase(),
    role: z.enum(STAFF_ROLES, { message: 'Choose their role' }),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'email' && !z.string().email().safeParse(v.email).success) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Enter a valid email address' });
    if (v.mode === 'username' && !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(v.username))
      ctx.addIssue({ code: 'custom', path: ['username'], message: 'Use 3 to 32 letters, numbers, dots, dashes or underscores' });
  });
type Values = z.infer<typeof schema>;
type Role = Values['role'];

export type PendingInvite = { id: string; email: string };

const MODE = 'rounded-md px-3 py-1 text-sm';

/**
 * Gives a staff member who has no login one: a username and temporary password shown on a slip, or an
 * invitation by email, tied to their record so it links itself when they accept. A pending invitation
 * can be re-shared instead.
 */
export function GiveLoginForm({
  staffId,
  suggestedUsername,
  schoolCode = null,
  defaultRole,
  actorRole,
  pending: pendingInvite,
  compact = false,
}: {
  staffId: string;
  suggestedUsername: string;
  /** Shown after the username: together they are the sign-in name, bilal@seena001. */
  schoolCode?: string | null;
  defaultRole?: string | null;
  /** The signed-in person's role: the list offers only the roles they may hand out. */
  actorRole: string;
  pending?: PendingInvite | null;
  compact?: boolean;
}) {
  const roleOptions = rolesToGrant(actorRole);
  // A role noted on the record that this person may not hand out is not pre-selected: they choose again.
  const knownRole = roleOptions.some((o) => o.value === defaultRole) ? (defaultRole as Role) : null;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState<{ email: string; delivery: InviteDelivery } | null>(null);
  const [slip, setSlip] = useState<LoginSlip | null>(null);
  const [again, setAgain] = useState(false);
  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { mode: 'username', email: '', username: suggestedUsername, role: (knownRole ?? '') as Role },
  });
  const mode = watch('mode');

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      if (v.mode === 'username') {
        const r = await createStaffLogin({ staffId, role: v.role, username: v.username });
        if (r.error || !r.slip) return void toast.error(r.error ?? 'Could not create the login.');
        toast.success('Login created. Give them the slip now. The password shows only once.');
        // No refresh: it would drop this person from the list, and the one-time password with them.
        setSlip(r.slip);
        return;
      }
      const r = await inviteStaffLogin({ email: v.email, role: v.role, staffId });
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

  if (slip) return <LoginSlipCard slip={slip} />;
  if (sent) return <InviteLinkPanel email={sent.email} delivery={sent.delivery} />;

  if (pendingInvite && !again) {
    return (
      <div className="space-y-2 text-sm" data-testid="pending-login">
        <p>
          Invitation sent to <span className="font-medium">{pendingInvite.email}</span>. They show as a teacher once they accept.
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => showLink(pendingInvite)}>
            Copy the link again
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAgain(true)}>
            Use a different email or a username
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2" noValidate data-testid="give-login-form">
      <div className="inline-flex rounded-md border p-0.5" role="radiogroup" aria-label="How they sign in">
        {(
          [
            ['username', 'Username and password'],
            ['email', 'Email invitation'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            className={`${MODE} ${mode === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            onClick={() => setValue('mode', value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={compact ? 'flex flex-wrap items-end gap-2' : 'space-y-3'}>
        {mode === 'username' ? (
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor={`gl-username-${staffId}`}>Username</Label>
            <div className="flex items-center gap-1">
              <Input id={`gl-username-${staffId}`} autoComplete="off" {...register('username')} />
              {schoolCode && <span className="whitespace-nowrap text-sm text-muted-foreground">@{schoolCode}</span>}
            </div>
            {errors.username && <p className="text-xs text-destructive">{errors.username.message}</p>}
          </div>
        ) : (
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor={`gl-email-${staffId}`}>Their email</Label>
            <Input id={`gl-email-${staffId}`} type="email" placeholder="teacher@gmail.com" {...register('email')} />
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
          </div>
        )}
      <div className="space-y-1">
        <Label htmlFor={`gl-role-${staffId}`}>Role</Label>
        <select id={`gl-role-${staffId}`} className="h-10 w-full rounded-md border bg-background px-2 text-sm" {...register('role')}>
          {!knownRole && <option value="">Choose their role</option>}
          {roleOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {errors.role && <p className="text-xs text-destructive">{errors.role.message}</p>}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : mode === 'username' ? 'Create login' : 'Send login invitation'}
      </Button>
      </div>
      {mode === 'username' && <p className="text-xs text-muted-foreground">You get a slip with a temporary password. They set their own when they first sign in.</p>}
    </form>
  );
}
