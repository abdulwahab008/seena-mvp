'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { mapDeviceCode, registerDevice, saveAttendanceRule, setClockOffset, type BiometricState } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SelectFinder } from '@/components/ui/select-finder';

const initial: BiometricState = { error: null };

function useToastOnSuccess(state: BiometricState) {
  const router = useRouter();
  useEffect(() => {
    if (state.message) {
      toast.success(state.message);
      router.refresh();
    }
  }, [state, router]);
}

export function RegisterDeviceForm({ campusId }: { campusId: string }) {
  const [state, action, pending] = useActionState(registerDevice, initial);
  useToastOnSuccess(state);
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-end gap-3" data-testid="register-device-form">
        <input type="hidden" name="campusId" value={campusId} />
        <div className="min-w-40 flex-1 space-y-1">
          <Label htmlFor="deviceSerial">Device serial number</Label>
          <Input id="deviceSerial" name="deviceSerial" required placeholder="e.g. ZK-GATE-01" />
        </div>
        <div className="min-w-40 flex-1 space-y-1">
          <Label htmlFor="deviceLabel">Where it is (optional)</Label>
          <Input id="deviceLabel" name="label" placeholder="e.g. Main gate" />
        </div>
        <Button type="submit" disabled={pending} data-testid="register-device">
          Add machine
        </Button>
      </form>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.apiKey && (
        <div className="rounded-md border border-warning bg-warning-muted p-3 text-sm" data-testid="device-key-once">
          <p className="font-medium">Secret key for {state.serial}. Copy it now; it is shown only once.</p>
          <code className="mt-1 block break-all font-mono text-xs" data-testid="device-key">{state.apiKey}</code>
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer">Technical details for whoever installs the machine</summary>
            <p className="pt-1">
              The connector at the school signs each batch with HMAC-SHA256 using sha256(this key) as the secret, and sends it to <code>/api/webhooks/biometric</code> with the header <code>x-device-serial</code>.
            </p>
          </details>
        </div>
      )}
    </div>
  );
}

export function MapCodeForm({ devices, staff, defaultDeviceId, defaultCode }: { devices: { id: string; serial: string }[]; staff: { id: string; name: string }[]; defaultDeviceId?: string; defaultCode?: string }) {
  const [state, action, pending] = useActionState(mapDeviceCode, initial);
  useToastOnSuccess(state);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" data-testid="map-code-form">
      <div className="space-y-1">
        <Label>Machine</Label>
        <select name="deviceId" defaultValue={defaultDeviceId} required aria-label="Device" className="h-10 rounded-md border bg-background px-2 text-sm">
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.serial}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label>Number on the machine</Label>
        <Input name="code" required defaultValue={defaultCode} aria-label="Code on device" className="w-32" />
      </div>
      <div className="space-y-1">
        <Label>Staff member</Label>
        <select name="staffId" required aria-label="Staff member" className="h-10 rounded-md border bg-background px-2 text-sm">
          <option value="">Choose…</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <SelectFinder />
      </div>
      <Button type="submit" disabled={pending} data-testid="map-code">
        Match
      </Button>
      {state.error && <p role="alert" className="w-full text-sm text-destructive">{state.error}</p>}
    </form>
  );
}

export function ClockOffsetForm({ deviceId, current }: { deviceId: string; current: number }) {
  const [state, action, pending] = useActionState(setClockOffset, initial);
  useToastOnSuccess(state);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="deviceId" value={deviceId} />
      <Input name="offsetSeconds" type="number" defaultValue={current} aria-label="Clock offset in seconds" className="h-8 w-28" />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        Save
      </Button>
      {state.error && <span role="alert" className="text-xs text-destructive">{state.error}</span>}
    </form>
  );
}

export function AttendanceRuleForm({ campusId, startTime, graceMinutes }: { campusId: string; startTime: string; graceMinutes: number }) {
  const [state, action, pending] = useActionState(saveAttendanceRule, initial);
  useToastOnSuccess(state);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" data-testid="attendance-rule-form">
      <input type="hidden" name="campusId" value={campusId} />
      <div className="space-y-1">
        <Label htmlFor="startTime">School starts at</Label>
        <Input id="startTime" name="startTime" type="time" defaultValue={startTime} required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="graceMinutes">Late after (minutes)</Label>
        <Input id="graceMinutes" name="graceMinutes" type="number" min={0} max={240} defaultValue={graceMinutes} required />
      </div>
      <Button type="submit" disabled={pending}>
        Save hours
      </Button>
      {state.error && <p role="alert" className="w-full text-sm text-destructive">{state.error}</p>}
    </form>
  );
}
