'use client';

import Link from '@/components/app-link';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
  loadRegisterRoster,
  bulkMarkAttendance,
  backfillRegister,
  lockAttendanceNow,
  requestAttendanceCorrection,
  syncQueuedRegister,
  type DayBlock,
  type RosterStudent,
} from './actions';
import { OFFLINE_QUEUE_KEY, enqueue, flushQueue, queueDepth, storeFor, waitingForOthers, type QueuedMark } from '@/lib/offline-queue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { todayPk } from '@/lib/dates';

// FR-G04: present -> absent -> late -> excused -> present, one tap, no
// dialog, no dropdown. The AC's own cycle names the 4th state "leave" —
// this schema's enum (FR-G02) calls the same concept 'excused'.
const CYCLE = ['present', 'absent', 'late', 'excused'] as const;

// FR-G05 AC1's own literal wording.
const SAVED_ON_DEVICE = 'Saved on device — will upload when online';

// Why there is no register to take on the chosen day.
const DAY_BLOCK_TEXT: Record<Exclude<DayBlock, null>, string> = {
  future: 'This date has not come yet. Attendance can only be marked for today or earlier.',
  weekly_off: 'This is not a school day for this campus, so there is no register to take. Choose a school day instead.',
  outside_session: "This date is outside the section's school year, so there is no register to take.",
};

function todayIso() {
  return todayPk();
}

function s_onLeave(students: RosterStudent[], enrolmentId: string): boolean {
  return students.some((s) => s.enrolmentId === enrolmentId && s.onLeave);
}

function StatusButton({ student, status, onTap }: { student: RosterStudent; status: string; onTap: () => void }) {
  const colors: Record<string, string> = {
    present: 'bg-success-muted text-success border-success/30',
    absent: 'bg-destructive-muted text-destructive border-destructive/30',
    late: 'bg-warning-muted text-foreground border-warning/30',
    excused: 'bg-info-muted text-info border-info/30',
  };
  return (
    <button
      type="button"
      onClick={onTap}
      className={`min-h-11 min-w-11 rounded-md border px-3 py-2 text-sm font-medium capitalize ${colors[status] ?? ''}`}
      aria-label={`${status.replace(/_/g, ' ')} · ${student.name} (${student.grNumber}) · Change attendance`}
      data-testid="register-status-tap"
    >
      {status.replace(/_/g, ' ')}
    </button>
  );
}

function CorrectionRequestControl({ enrolmentId, attendanceDate }: { enrolmentId: string; attendanceDate: string }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [newStatus, setNewStatus] = useState<(typeof CYCLE)[number]>('present');
  const [reason, setReason] = useState('');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const onSubmit = () => {
    const fd = new FormData();
    fd.set('enrolmentId', enrolmentId);
    fd.set('attendanceDate', attendanceDate);
    fd.set('newStatus', newStatus);
    fd.set('reason', reason);
    startTransition(async () => {
      const result = await requestAttendanceCorrection({ error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Correction requested.');
        fields.reset();
        setOpen(false);
        setReason('');
      }
    });
  };

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`request-correction-open-${enrolmentId}`}>
        Request correction
      </Button>
    );
  }

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-center gap-1">
        <Select name="newStatus" value={newStatus} onValueChange={(v) => setNewStatus(v as (typeof CYCLE)[number])}>
          <SelectTrigger aria-label="Corrected status" className="h-8 w-28" data-testid={`correction-status-trigger-${enrolmentId}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CYCLE.map((s) => (
              <SelectItem key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input aria-label="Reason (min 15 chars)"
          name="reason"
          placeholder="Reason (min 15 chars)"
          className="h-8 w-56"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          data-testid={`correction-reason-${enrolmentId}`}
        />
        <Button type="button" size="sm" disabled={pending} onClick={onSubmit} data-testid={`correction-submit-${enrolmentId}`}>
          Submit
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

export function RegisterForm({
  sections,
  isAdmin,
  initialSectionId,
  initialDate,
  userId,
}: {
  sections: { id: string; label: string }[];
  isAdmin: boolean;
  /** Whose registers these are: each person has their own offline queue on a shared computer. */
  userId: string;
  /** From a link such as the teacher dashboard's "mark today's register": opens on that section. */
  initialSectionId?: string;
  initialDate?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [sectionId, setSectionId] = useState(initialSectionId ?? sections[0]?.id ?? '');
  const [attendanceDate, setAttendanceDate] = useState(initialDate ?? todayIso());
  const [holiday, setHoliday] = useState<string | null>(null);
  const [students, setStudents] = useState<RosterStudent[]>([]);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [arrivalTimes, setArrivalTimes] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [locked, setLocked] = useState(false);
  const [lockedAt, setLockedAt] = useState<string | null>(null);
  const [dayBlock, setDayBlock] = useState<DayBlock>(null);
  // A locked day nobody marked: an Owner, Principal or Vice Principal can fill the register in once.
  const [canBackfill, setCanBackfill] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillReason, setBackfillReason] = useState('');
  const [pendingUploads, setPendingUploads] = useState(0);
  const [othersWaiting, setOthersWaiting] = useState(0);
  const draining = useRef(false);
  // This person's own queue on the device (lib/offline-queue.ts, storeFor).
  const myQueue = useCallback(() => storeFor(window.localStorage, userId), [userId]);

  // FR-G05: drain whatever the device captured while it had no signal.
  // Runs on mount and on every 'online' event — a teacher who walks from
  // a dead-zone classroom to the staff room never touches this.
  const drain = useCallback(async () => {
    if (draining.current) return;
    draining.current = true;
    try {
      const report = await flushQueue(myQueue(), (entry) =>
        syncQueuedRegister({
          sectionId: entry.sectionId,
          attendanceDate: entry.attendanceDate,
          exceptions: entry.exceptions,
          idempotencyKey: entry.idempotencyKey,
          capturedAt: entry.capturedAt,
        }).catch(() => ({ kind: 'failed', retryable: true, error: 'Still offline.' }) as const)
      );
      setPendingUploads(report.remaining);
      if (report.applied > 0) toast.success(`Uploaded ${report.applied} register(s) saved on this device.`);
      // AC4: the locked-date rejection is never silent — the capture
      // became correction requests a Principal now has to decide.
      if (report.locked > 0) {
        toast.error(`That date was locked before your register uploaded — sent for approval as correction requests.`);
      }
      if (report.stale > 0) toast.error('A newer register was already saved for that date — your offline copy was not applied.');
      report.dropped.forEach((message) => toast.error(message));
    } finally {
      draining.current = false;
    }
  }, [myQueue]);

  useEffect(() => {
    setPendingUploads(queueDepth(myQueue()));
    setOthersWaiting(waitingForOthers(window.localStorage, OFFLINE_QUEUE_KEY, userId));
    if (navigator.onLine) void drain();

    const onOnline = () => void drain();
    const onOffline = () => setPendingUploads(queueDepth(myQueue()));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [drain, myQueue, userId]);

  // The register loads itself: the section and the date are already known, so there is nothing to
  // press. Each load is numbered and only the newest answer is used, so changing the section twice
  // quickly can never show the first section's students under the second section's name.
  const loadSeq = useRef(0);
  const onLoad = useCallback(() => {
    if (!sectionId || !attendanceDate) return;
    const seq = ++loadSeq.current;
    // The old roster is hidden while the new one loads, so a tap can't land on a list about to be replaced.
    setLoaded(false);
    startTransition(async () => {
      const result = await loadRegisterRoster(sectionId, attendanceDate);
      if (seq !== loadSeq.current) return;
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setHoliday(result.holiday);
      setDayBlock(result.dayBlock);
      setStudents(result.students);
      // A pupil on approved leave starts as excused; the teacher can still tap them to present.
      setMarks(Object.fromEntries(result.students.map((s) => [s.enrolmentId, s.currentStatus ?? (s.onLeave ? 'excused' : 'present')])));
      setLocked(result.locked);
      setLockedAt(result.lockedAt);
      setCanBackfill(result.canBackfill);
      setBackfilling(false);
      setBackfillReason('');
      setLoaded(true);
    });
  }, [sectionId, attendanceDate]);

  useEffect(() => {
    // Offline there is nothing to fetch; registers already captured on this device upload by themselves.
    if (navigator.onLine) onLoad();
  }, [onLoad]);

  const onLockNow = () => {
    startTransition(async () => {
      const result = await lockAttendanceNow(sectionId, attendanceDate);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Locked.');
        onLoad();
      }
    });
  };

  const onTap = (enrolmentId: string) => {
    setMarks((m) => {
      const current = m[enrolmentId] ?? 'present';
      const next = CYCLE[(CYCLE.indexOf(current as (typeof CYCLE)[number]) + 1) % CYCLE.length] ?? 'present';
      return { ...m, [enrolmentId]: next };
    });
  };

  const onSave = () => {
    // AC1: only the exceptions travel — every un-touched student stays
    // present server-side, so a zero-touch submit is a tiny fixed payload.
    // FR-G06 AC2: an unset arrival_time on a 'late' mark is left out
    // entirely — save_attendance_register() defaults it server-side.
    // A pupil on approved leave defaults to excused server-side, so their mark always travels —
    // otherwise "present" for a child who came in anyway would be lost.
    const leave = new Set(students.filter((s) => s.onLeave).map((s) => s.enrolmentId));
    const exceptions: QueuedMark[] = students
      .map((s) => ({ enrolmentId: s.enrolmentId, status: marks[s.enrolmentId] ?? 'present', arrivalTime: arrivalTimes[s.enrolmentId] || undefined }))
      .filter((m) => m.status !== 'present' || leave.has(m.enrolmentId));

    // AC1/AC3: the capture time is the device clock at submit, and it is
    // what marked_at will end up holding however much later this uploads.
    const captureOnDevice = () => {
      enqueue(myQueue(), {
        idempotencyKey: crypto.randomUUID(),
        sectionId,
        attendanceDate,
        exceptions,
        capturedAt: new Date().toISOString(),
      });
      setPendingUploads(queueDepth(myQueue()));
      toast.success(SAVED_ON_DEVICE);
    };

    if (!navigator.onLine) {
      captureOnDevice();
      return;
    }

    const fd = new FormData();
    fd.set('sectionId', sectionId);
    fd.set('attendanceDate', attendanceDate);
    fd.set('exceptions', JSON.stringify(exceptions));
    startTransition(async () => {
      try {
        const result = await bulkMarkAttendance({ error: null, saved: null }, fd);
        if (result.error) toast.error(result.error);
        else toast.success(`Register saved — ${result.saved} student(s).`);
      } catch {
        // The connection died mid-flight rather than before it — same
        // outcome for the teacher, who must never mark the register twice.
        captureOnDevice();
      }
    });
  };

  // The missed register: only the pupils with no mark for the day are sent; the rest are left as they are.
  const onBackfill = () => {
    const unmarked = students.filter((s) => s.currentStatus === null);
    const fd = new FormData();
    fd.set('sectionId', sectionId);
    fd.set('attendanceDate', attendanceDate);
    fd.set('reason', backfillReason);
    fd.set(
      'exceptions',
      JSON.stringify(
        unmarked
          .map((s) => ({ enrolmentId: s.enrolmentId, status: marks[s.enrolmentId] ?? 'present', arrivalTime: arrivalTimes[s.enrolmentId] || undefined }))
          .filter((m) => m.status !== 'present' || s_onLeave(students, m.enrolmentId))
      )
    );
    startTransition(async () => {
      const result = await backfillRegister({ error: null, saved: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success(`Missed register filled in — ${result.saved} student(s).`);
        onLoad();
      }
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="section">Section</Label>
          <Select value={sectionId} onValueChange={setSectionId}>
            <SelectTrigger id="section" className="w-48" data-testid="register-section-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sections.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="attendanceDate">Date</Label>
          <DatePicker
            id="attendanceDate"
            value={attendanceDate}
            onChange={setAttendanceDate}
            data-testid="register-date"
          />
        </div>
        <Button type="button" variant="outline" disabled={pending} onClick={onLoad} data-testid="register-load">
          {pending && !loaded ? 'Loading…' : 'Refresh'}
        </Button>
      </div>

      {pendingUploads > 0 && (
        <p className="rounded-lg border border-info/30 bg-info-muted p-3 text-sm text-info" data-testid="offline-queue-banner">
          {SAVED_ON_DEVICE} — <span data-testid="offline-queue-depth">{pendingUploads}</span> register(s) waiting to upload.
        </p>
      )}

      {othersWaiting > 0 && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground" data-testid="offline-queue-others">
          {othersWaiting} register(s) marked on this device by someone else are waiting. They upload when that person signs in here again; they are not sent under your name.
        </p>
      )}

      {loaded && holiday && (
        <p className="rounded-lg border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="register-holiday-banner">
          {holiday} — this is a declared holiday. The register is read-only.
        </p>
      )}

      {loaded && !holiday && dayBlock && (
        <p className="rounded-lg border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="register-dayblock-banner">
          {DAY_BLOCK_TEXT[dayBlock]}
        </p>
      )}

      {loaded && !holiday && !dayBlock && locked && (
        <p className="rounded-lg border border-destructive/30 bg-destructive-muted p-3 text-sm text-destructive" data-testid="register-locked-banner">
          {lockedAt
            ? `Locked at ${new Date(lockedAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' })}. Ask for a correction to change a mark.`
            : 'No attendance policy is set for this campus and session, so the register cannot be edited. Ask the principal to set one under Attendance Policy.'}
        </p>
      )}

      {loaded && !holiday && !dayBlock && locked && canBackfill && !backfilling && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info/30 bg-info-muted p-3 text-sm text-info" data-testid="register-backfill-offer">
          <span>
            {students.filter((s) => s.currentStatus === null).length} student(s) have no mark for this day. You can fill the register in once, with a reason; it is recorded in the
            attendance audit trail and no absence message is sent.
          </span>
          <Button type="button" size="sm" onClick={() => setBackfilling(true)} data-testid="register-backfill-open">
            Fill in this register
          </Button>
        </div>
      )}

      {loaded && !holiday && !dayBlock && (
        <div className="space-y-2">
          {students.length === 0 ? (
            <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground" data-testid="register-no-students">
              No students are in this section yet.{' '}
              <Link href="/students" className="font-medium text-primary underline">
                Add students
              </Link>{' '}
              first, then come back to mark them.
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {students.map((s) => (
                <li
                  key={s.enrolmentId}
                  className="flex min-h-12 items-center justify-between gap-2 p-3 text-sm"
                  data-testid={`register-row-${s.enrolmentId}`}
                >
                  <span>
                    {s.name} <span className="text-muted-foreground">({s.grNumber})</span>
                    {s.onLeave && (
                      <span className="ms-2 rounded bg-info-muted px-1.5 py-0.5 text-xs text-info" data-testid={`register-on-leave-${s.enrolmentId}`}>
                        On approved leave
                      </span>
                    )}
                  </span>
                  {locked && backfilling && s.currentStatus === null ? (
                    <StatusButton student={s} status={marks[s.enrolmentId] ?? 'present'} onTap={() => onTap(s.enrolmentId)} />
                  ) : locked ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs capitalize text-muted-foreground" data-testid={`register-current-status-${s.enrolmentId}`}>
                        {(s.currentStatus ?? 'present').replace(/_/g, ' ')}
                      </span>
                      <CorrectionRequestControl enrolmentId={s.enrolmentId} attendanceDate={attendanceDate} />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      {marks[s.enrolmentId] === 'late' && (
                        <Input aria-label={`Arrival for ${s.name} (${s.grNumber})`}
                          type="time"
                          className="h-9 w-28"
                          placeholder="Arrival"
                          value={arrivalTimes[s.enrolmentId] ?? ''}
                          onChange={(e) => setArrivalTimes((m) => ({ ...m, [s.enrolmentId]: e.target.value }))}
                          data-testid={`register-arrival-time-${s.enrolmentId}`}
                        />
                      )}
                      <StatusButton student={s} status={marks[s.enrolmentId] ?? 'present'} onTap={() => onTap(s.enrolmentId)} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {locked && backfilling && (
            <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-end gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
              <div className="min-w-64 flex-1 space-y-1">
                <Label htmlFor="backfillReason">Why was this register missed?</Label>
                <Input
                  id="backfillReason"
                  value={backfillReason}
                  onChange={(e) => setBackfillReason(e.target.value)}
                  placeholder="At least 10 characters"
                  data-testid="register-backfill-reason"
                />
              </div>
              <Button type="button" disabled={pending || backfillReason.trim().length < 10} onClick={onBackfill} data-testid="register-backfill-save">
                {pending ? 'Saving…' : 'Save missed register'}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setBackfilling(false)}>
                Cancel
              </Button>
            </div>
          )}
          {/* Kept in view at the bottom of the screen, so a long class list never hides Save. */}
          {!locked && students.length > 0 && (
            <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
              {students.length > 0 && (
                <Button type="button" disabled={pending} onClick={onSave} data-testid="register-save">
                  {pending ? 'Saving…' : 'Save register'}
                </Button>
              )}
              {isAdmin && students.length > 0 && (
                <Button type="button" variant="outline" disabled={pending} onClick={onLockNow} data-testid="register-lock-now">
                  Lock now
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
