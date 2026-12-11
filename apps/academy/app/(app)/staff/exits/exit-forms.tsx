'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { clearItem, completeExit, initiateExit, waiveItem, type ExitState } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { Modal } from '@/components/ui/modal';
import { SelectFinder } from '@/components/ui/select-finder';

const initial: ExitState = { error: null };

function useSuccess(state: ExitState, then?: (s: ExitState) => void) {
  const router = useRouter();
  useEffect(() => {
    if (state.message) {
      toast.success(state.message);
      router.refresh();
      then?.(state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, router]);
}

export function InitiateExitForm({ staffId }: { staffId: string }) {
  // On success the server action redirects to the new exit's checklist page, so only the error state renders here.
  const [state, action, pending] = useActionState(initiateExit, initial);
  const [type, setType] = useState('resignation');
  return (
    <form action={action} className="space-y-3" data-testid="initiate-exit-form">
      <input type="hidden" name="staffId" value={staffId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="exitType">Type of exit</Label>
          <select id="exitType" name="exitType" value={type} onChange={(e) => setType(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
            <option value="resignation">Resignation</option>
            <option value="termination">Termination</option>
            <option value="contract_expiry">Contract expiry</option>
            <option value="retirement">Retirement</option>
            <option value="death">Death</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="noticeDate">Notice given on</Label>
          <DatePicker id="noticeDate" name="noticeDate" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lastWorkingDate">Last working date</Label>
          <DatePicker id="lastWorkingDate" name="lastWorkingDate" required />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="reason">Reason (optional)</Label>
        <Input id="reason" name="reason" />
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive" data-testid="exit-error">{state.error}</p>}
      <Button type="submit" disabled={pending} data-testid="start-exit">
        Start exit
      </Button>
    </form>
  );
}

export function ClearButton({ exitId, itemCode }: { exitId: string; itemCode: string }) {
  const [state, action, pending] = useActionState(clearItem, initial);
  useSuccess(state);
  return (
    <form action={action} className="inline-flex items-center gap-2">
      <input type="hidden" name="exitId" value={exitId} />
      <input type="hidden" name="itemCode" value={itemCode} />
      <Button type="submit" size="sm" disabled={pending} data-testid={`clear-${itemCode}`}>
        Mark cleared
      </Button>
      {state.error && <span role="alert" className="text-xs text-destructive">{state.error}</span>}
    </form>
  );
}

export function WaiveForm({ exitId, itemCode }: { exitId: string; itemCode: string }) {
  const [state, action, pending] = useActionState(waiveItem, initial);
  const [open, setOpen] = useState(false);
  useSuccess(state, () => setOpen(false));
  if (!open)
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`open-waive-${itemCode}`}>
        Waive
      </Button>
    );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="exitId" value={exitId} />
      <input type="hidden" name="itemCode" value={itemCode} />
      <Input name="reason" placeholder="Reason (at least 10 characters)" aria-label={`Waiver reason for ${itemCode}`} className="h-8 w-64" required />
      <Button type="submit" size="sm" disabled={pending} data-testid={`waive-${itemCode}`}>
        Record waiver
      </Button>
      {state.error && <span role="alert" className="text-xs text-destructive">{state.error}</span>}
    </form>
  );
}

export function CompleteExitForm({ exitId, stillTeaching, canLeaveTeaching }: { exitId: string; stillTeaching: boolean; canLeaveTeaching: boolean }) {
  const [state, action, pending] = useActionState(completeExit, initial);
  useSuccess(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="exitId" value={exitId} />
      {stillTeaching && canLeaveTeaching && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="leaveTeaching" className="mt-1" data-testid="leave-teaching" />
          <span>Complete it anyway. Their periods and class stay in their name until the timetable is changed.</span>
        </label>
      )}
      <Button type="submit" disabled={pending} data-testid="complete-exit">
        Complete exit and revoke access
      </Button>
      {state.error && <p role="alert" className="text-sm text-destructive" data-testid="complete-error">{state.error}</p>}
    </form>
  );
}

/** Starts an exit from the Exits page: pick the person, then the same form as on their profile. */
export function StartExitButton({ staff }: { staff: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [staffId, setStaffId] = useState('');
  return (
    <>
      <Button onClick={() => setOpen(true)} data-testid="open-start-exit">
        Start an exit
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Start an exit" description="A clearance checklist is created for each department once you start." size="lg">
        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="exit-staff">Who is leaving?</Label>
            <select id="exit-staff" value={staffId} onChange={(e) => setStaffId(e.target.value)} className="h-10 w-full rounded-md border bg-background px-2 text-sm">
              <option value="">Choose a staff member…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <SelectFinder />
          </div>
          {staffId && <InitiateExitForm key={staffId} staffId={staffId} />}
        </div>
      </Modal>
    </>
  );
}
