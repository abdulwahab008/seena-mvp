'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { approveList, cancelList, placeHold, prepareList, releaseHold, setPurging } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { ConfirmDialog } from '@/components/ui/modal';
import { useConfirm } from '@/components/use-confirm';

// Audit HR-03. Purging is off until the school turns it on, and even then nothing is removed
// until someone has read the list and approved it.

export function PurgeSwitch({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [ask, confirmDialog] = useConfirm();

  async function toggle() {
    const ok = await ask(
      enabled
        ? {
            title: 'Turn purging off?',
            description: 'No more lists will be prepared. A list that is waiting for approval, or being carried out, is cancelled. What has already been removed stays removed.',
            confirmLabel: 'Turn off',
          }
        : {
            title: 'Turn purging on?',
            description:
              'On the 1st of each month a list of what is due is prepared for you. Nothing on it is removed until an Owner or Super Admin approves that list. You can turn this off again at any time.',
            confirmLabel: 'Turn on',
          },
    );
    if (!ok) return;
    startTransition(async () => {
      const r = await setPurging(!enabled);
      setError(r.error);
      if (!r.error) {
        toast.success(enabled ? 'Purging is off.' : 'Purging is on. Nothing is removed until a list is approved.');
        router.refresh();
      }
    });
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <Button type="button" variant={enabled ? 'outline' : 'default'} disabled={pending} onClick={toggle} data-testid="purge-switch">
        {enabled ? 'Turn purging off' : 'Turn purging on'}
      </Button>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
      {confirmDialog}
    </span>
  );
}

export function PrepareListButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="space-y-1">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        data-testid="prepare-list"
        onClick={() =>
          startTransition(async () => {
            const r = await prepareList();
            setError(r.error);
            if (r.error) return;
            // straight to the list: reading it is the next thing to do
            if (r.runId) router.push(`/settings/retention/${r.runId}`);
            else router.refresh();
          })
        }
      >
        {pending ? 'Preparing…' : 'Prepare a list for approval'}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </span>
  );
}

export function ApproveListButton({ runId, toRemove }: { runId: string; toRemove: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="space-y-1">
      <Button type="button" variant="destructive" onClick={() => setOpen(true)} disabled={pending} data-testid="approve-list">
        Approve this list
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        pending={pending}
        destructive
        confirmWord="PURGE"
        confirmLabel="Approve and purge"
        title={`Approve removing ${toRemove.toLocaleString('en-PK')} records?`}
        description="The next nightly job (03:30) removes everything on this list that is still due. It cannot be undone or restored from this screen. Until the job runs you can still cancel."
        onConfirm={() =>
          startTransition(async () => {
            const r = await approveList(runId);
            setError(r.error);
            setOpen(false);
            if (!r.error) {
              toast.success('Approved. The nightly job will carry it out.');
              router.refresh();
            }
          })
        }
      />
    </span>
  );
}

export function CancelListForm({ runId, approved }: { runId: string; approved: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)} data-testid="cancel-list">
        {approved ? 'Stop this list' : 'Cancel this list'}
      </Button>
    );
  }
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const r = await cancelList({ runId, reason });
          setError(r.error);
          if (!r.error) {
            toast.success('The list is cancelled. Nothing more will be removed from it.');
            setOpen(false);
            router.refresh();
          }
        });
      }}
    >
      <span className="min-w-56 flex-1 space-y-1">
        <Label htmlFor="cancel-reason">Why is it being cancelled?</Label>
        <Input id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required data-testid="cancel-reason" />
      </span>
      <Button type="submit" variant="outline" disabled={pending} data-testid="cancel-list-confirm">
        {pending ? 'Cancelling…' : 'Cancel the list'}
      </Button>
      <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
        Keep it
      </Button>
      {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
    </form>
  );
}

export function HoldForm() {
  const router = useRouter();
  const [grNumber, setGrNumber] = useState('');
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay under the form.
  const fields = useFieldErrors();
  return (
    <FieldErrorsForm
      fields={fields}
      className="flex flex-wrap items-end gap-2"
      data-testid="hold-form"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const r = await placeHold({ grNumber, reason });
          setError(fields.take(r));
          if (!r.error) {
            toast.success('Hold placed. Nothing of this student will be purged.');
            setGrNumber('');
            setReason('');
            router.refresh();
          }
        });
      }}
    >
      <span className="w-40 space-y-1">
        <Label htmlFor="hold-gr">GR number</Label>
        <Input id="hold-gr" name="grNumber" value={grNumber} onChange={(e) => setGrNumber(e.target.value)} maxLength={40} required data-testid="hold-gr" />
      </span>
      <span className="min-w-56 flex-1 space-y-1">
        <Label htmlFor="hold-reason">Why must the records be kept?</Label>
        <Input id="hold-reason" name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required placeholder="For example: fee dispute, court order" data-testid="hold-reason" />
      </span>
      <Button type="submit" disabled={pending} data-testid="hold-submit">
        {pending ? 'Saving…' : 'Place hold'}
      </Button>
      {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
    </FieldErrorsForm>
  );
}

export function ReleaseHoldButton({ holdId, studentName }: { holdId: string; studentName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="release-hold" aria-label={`Release the hold on ${studentName}`}>
        Release
      </Button>
    );
  }
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const r = await releaseHold({ holdId, note });
          setError(r.error);
          if (!r.error) {
            toast.success('Hold released.');
            setOpen(false);
            router.refresh();
          }
        });
      }}
    >
      <span className="min-w-56 flex-1 space-y-1">
        <Label htmlFor={`release-${holdId}`}>Why can the hold on {studentName} end?</Label>
        <Input id={`release-${holdId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} required data-testid="release-note" />
      </span>
      <Button type="submit" size="sm" disabled={pending} data-testid="release-hold-confirm">
        {pending ? 'Releasing…' : 'Release hold'}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
        Keep the hold
      </Button>
      {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
    </form>
  );
}
