'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { readMarkEntrySheet, saveMarks, setExamAttendance } from './actions';
import { OcrReviewPanel } from './ocr-review-panel';
import type { MarkEntrySheet, MarkSectionOption, MarkSubjectOption } from '@/lib/exams/mark-query';
import { nextPaper, ownPapersInOrder, type MarkPaper } from '@/lib/exams/mark-papers';
import {
  ABSENCE_REASONS_BY_STATUS,
  EXAM_ATTENDANCE_STATUSES,
  examReportSymbol,
  markSourceLabel,
  unlockMinutesLeft,
  validateMarkCell,
  type ExamAbsenceReason,
  type ExamAttendanceStatus,
  type MarkComponentCode,
} from '@/lib/validation/exams';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useConfirm } from '@/components/use-confirm';

/**
 * FR-I12's grid.
 *
 * AC3 ("moves down a column using Enter or Tab only, each value autosaves as
 * draft within 2 seconds without a page reload") and AC4 ("the device loses
 * connectivity mid-entry... queued values flush in ONE batch... with no
 * duplicates") are the two that shape this file:
 *
 *   * every accepted cell goes into one pending map and one debounced flush,
 *     so forty cells typed quickly are one request, not forty;
 *   * a flush attempted while navigator.onLine is false does not fire and
 *     does not clear the map — it mints ONE client batch id (once, and reused
 *     across every retry of that queue) and waits for the 'online' event;
 *   * a failed flush puts its cells back, so nothing is lost by a round trip
 *     that never landed.
 *
 * AC1/AC2's cell validation is validateMarkCell(), which is the same rule
 * trg_mark_range_check enforces in SQL. An invalid cell is never queued, so
 * no value is persisted, and nothing moves the focus — the caret stays where
 * the teacher is already typing.
 *
 * FR-I11 adds the status column. It is deliberately NOT part of the autosave
 * queue: marking someone Absent, Exempt or Debarred is a deliberate act with
 * a reason code attached, not a value typed under one's fingers, and it is
 * written straight through so the refusals (an exemption a teacher may not
 * grant, a candidate whose marks are already in) arrive while the user is
 * still looking at the row. A non-present row's mark cells are disabled
 * because the database would refuse them anyway — see
 * trg_block_marks_when_not_present.
 *
 * FR-G05's lib/offline-queue.ts is deliberately NOT reused. Its QueuedRegister
 * is shaped around one attendance register per (section, date) — a whole
 * submission the teacher makes once — and generalising it would mean
 * rewriting a shipped FR's module and its tests to fit a queue whose unit is
 * a single cell that is overwritten as the teacher retypes it. That module's
 * own header notes it does not survive a hard reload either, so the
 * localStorage it buys is not the difference it looks like.
 */
const AUTOSAVE_MS = 600;

type Props = {
  examTermId: string;
  sections: MarkSectionOption[];
  subjects: MarkSubjectOption[];
  /** From a link (?section=…&subject=…): open straight on that sheet. */
  initialSectionId?: string;
  initialSubjectId?: string;
  /** Audit UX-03. The papers allocated to the person signed in; listed first and walked by "Next". */
  ownPapers?: MarkPaper[];
};

/** The section and subject a teacher last opened for a term, kept on this device so the next visit starts there. */
const lastChoiceKey = (examTermId: string) => `seena.marks.last.${examTermId}`;

type PendingCell = { enrolmentId: string; component: MarkComponentCode; marksObtained: number | null };

const cellKey = (enrolmentId: string, component: string) => `${enrolmentId}:${component}`;

/** Rows are addressed by roll number where there is one — that is what a teacher reads. */
const rowKey = (student: { roll_no: number | null; enrolment_id: string }) =>
  student.roll_no ?? student.enrolment_id;

// FR-I11: no row is ever "status unknown" — a candidate with nothing recorded
// sat the paper.
const rowStatus = (
  attendance: Record<string, { status: ExamAttendanceStatus; reason: ExamAbsenceReason | null }>,
  enrolmentId: string,
): ExamAttendanceStatus => attendance[enrolmentId]?.status ?? 'present';

export function MarkGrid({ examTermId, sections, subjects, initialSectionId, initialSubjectId, ownPapers = [] }: Props) {
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  // Set when the section and subject were filled in for the teacher (from a link or from their last
  // visit); the sheet then opens by itself instead of waiting for three more clicks.
  const autoOpenRef = useRef(false);
  // Only the newest "open" is shown: the sheet reopened on arrival must not land on top of one the
  // teacher has since chosen by hand.
  const openSeqRef = useRef(0);
  const [sheet, setSheet] = useState<MarkEntrySheet | null>(null);
  const [loading, setLoading] = useState(false);

  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // FR-I11, keyed by enrolment. Always populated for every candidate, so the
  // grid never infers "sat the paper" from an empty cell.
  const [attendance, setAttendance] = useState<
    Record<string, { status: ExamAttendanceStatus; reason: ExamAbsenceReason | null }>
  >({});
  const [status, setStatus] = useState('');
  const [queued, setQueued] = useState(0);
  // Audit ACAD-05. Set once a save has failed and marks are still waiting: 'connection' while the
  // page keeps trying by itself, or the server's own refusal. The warning stays up until they land.
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [ask, confirmDialog] = useConfirm();

  const pendingRef = useRef<Map<string, PendingCell>>(new Map());
  // The batch on the wire, or one whose request never came back and is waiting to be sent again
  // exactly as it was. Cells leave it only when the server has confirmed them.
  const sendingRef = useRef<{ cells: PendingCell[]; batchId: string | undefined } | null>(null);
  const busyRef = useRef(false);
  const retryRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({ timer: null, attempt: 0 });
  const batchIdRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputsRef = useRef<Record<string, HTMLInputElement | null>>({});
  const sheetRef = useRef<MarkEntrySheet | null>(null);
  sheetRef.current = sheet;

  const sectionsSubjects = subjects.filter(
    (s) => s.classLevelId === sections.find((sec) => sec.id === sectionId)?.classLevelId,
  );

  // Audit UX-03. A subject teacher's own papers come first in both pickers, and "Next" walks them.
  const own = ownPapersInOrder(sections, subjects, ownPapers);
  const ownSectionIds = new Set(own.map((p) => p.sectionId));
  const ownSubjectIds = new Set(own.filter((p) => p.sectionId === sectionId).map((p) => p.subjectId));
  const ownSections = sections.filter((s) => ownSectionIds.has(s.id));
  const otherSections = sections.filter((s) => !ownSectionIds.has(s.id));
  const ownSubjects = sectionsSubjects.filter((s) => ownSubjectIds.has(s.subjectId));
  const otherSubjects = sectionsSubjects.filter((s) => !ownSubjectIds.has(s.subjectId));
  // Offered for the sheet on screen, not for a half-made choice in the pickers.
  const upNext = sheet && !loading && sectionId && subjectId ? nextPaper(sections, subjects, own, { sectionId, subjectId }) : null;

  /** Every cell typed and not yet confirmed by the server, counted once. */
  const countWaiting = () => {
    const keys = new Set(pendingRef.current.keys());
    for (const c of sendingRef.current?.cells ?? []) keys.add(cellKey(c.enrolmentId, c.component));
    return keys.size;
  };

  // Audit ACAD-05. One request at a time, and a cell is forgotten only when the server has
  // answered for it. Before this, cells left the queue as the request was sent: a request that
  // never came back (the connection dropped while the browser still thought it was online) lost
  // them without a word, and nothing tried again.
  const flush = useCallback(async (): Promise<void> => {
    const examSubjectId = sheetRef.current?.exam_subject_id;
    if (!examSubjectId) return;
    // The request on the wire calls flush again when it comes back.
    if (busyRef.current) return;
    if (!sendingRef.current && pendingRef.current.size === 0) return;

    // AC4. Offline is checked here rather than caught as a failure, because a
    // request that never leaves the device is not an error to report — it is
    // a queue to hold, under one batch id so the eventual flush is replayable.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      batchIdRef.current ??= crypto.randomUUID();
      setQueued(countWaiting());
      setStatus('Offline — held for sending');
      return;
    }
    if (retryRef.current.timer) {
      clearTimeout(retryRef.current.timer);
      retryRef.current.timer = null;
    }

    // A batch whose request never came back goes again as it was (the server may have saved it,
    // and under its batch id a second copy is recognised). What was typed since is the next batch.
    if (!sendingRef.current) {
      sendingRef.current = { cells: [...pendingRef.current.values()], batchId: batchIdRef.current ?? undefined };
      pendingRef.current.clear();
      batchIdRef.current = null;
    }
    const batch = sendingRef.current;
    busyRef.current = true;
    setStatus('Saving…');

    let result: Awaited<ReturnType<typeof saveMarks>>;
    let dropped = false;
    try {
      result = await saveMarks({ examSubjectId, cells: batch.cells, clientBatchId: batch.batchId });
    } catch {
      // No answer at all: the connection dropped, or the server could not be reached.
      dropped = true;
      result = { error: 'The connection dropped before these marks were saved.' };
    }
    busyRef.current = false;

    if (result.error) {
      if (dropped) {
        // Keep the batch and try again by itself, a little later each time (2s, 4s … 30s).
        const attempt = ++retryRef.current.attempt;
        retryRef.current.timer = setTimeout(() => void flush(), Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
        setSaveProblem('connection');
        setStatus('Not saved — trying again');
      } else {
        // The server answered and refused, so sending the same thing again will not help. The
        // cells go back to the queue, never over something typed since, and wait for the teacher.
        for (const c of batch.cells) {
          const key = cellKey(c.enrolmentId, c.component);
          if (!pendingRef.current.has(key)) pendingRef.current.set(key, c);
        }
        sendingRef.current = null;
        setSaveProblem(result.error);
        setStatus('Not saved');
        toast.error(result.error);
      }
      setQueued(countWaiting());
      return;
    }

    sendingRef.current = null;
    retryRef.current.attempt = 0;
    setQueued(countWaiting());
    setStatus(result.replayed ? 'Already saved' : `Saved ${result.saved}`);
    if (pendingRef.current.size > 0) void flush();
    else setSaveProblem(null);
  }, []);

  /** Send what is waiting and wait for the answer. Used before leaving the sheet. */
  const settle = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const until = Date.now() + 8000;
    for (let round = 0; round < 3; round += 1) {
      await flush();
      while (busyRef.current && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      // Done, or a batch is waiting for its retry and another round will not change that.
      if (countWaiting() === 0 || sendingRef.current) break;
    }
  }, [flush]);

  const unsavedMessage = () => {
    const n = countWaiting();
    return `${n} ${n === 1 ? 'mark on this sheet is' : 'marks on this sheet are'} not saved yet. Wait for "Saved", or discard ${n === 1 ? 'it' : 'them'} in the red box.`;
  };

  /** Leaving the sheet (another section or subject) waits for what was typed to be saved. */
  const leaveSheet = (apply: () => void) => {
    if (countWaiting() === 0) {
      apply();
      return;
    }
    void (async () => {
      await settle();
      if (countWaiting() > 0) {
        toast.error(unsavedMessage());
        return;
      }
      apply();
    })();
  };

  const schedule = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }, [flush]);

  useEffect(() => {
    const onOnline = () => {
      setStatus('Back online — sending');
      void flush();
    };
    const onOffline = () => setStatus('Offline — held for sending');
    // Audit ACAD-05: closing or leaving the page with marks still waiting asks first, and a tab
    // being put away sends what it has straight away instead of waiting for the timer.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingRef.current.size === 0 && !sendingRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const retry = retryRef.current;
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHidden);
      if (retry.timer) clearTimeout(retry.timer);
    };
  }, [flush]);

  // Start where the teacher left off: a link's section and subject win, then the last sheet opened
  // for this term on this device, then their first own paper. Anything no longer on offer (a
  // section since closed) is ignored.
  useEffect(() => {
    let section = initialSectionId ?? '';
    let subject = initialSubjectId ?? '';
    if (!section) {
      try {
        const saved = JSON.parse(window.localStorage.getItem(lastChoiceKey(examTermId)) ?? 'null') as { sectionId?: string; subjectId?: string } | null;
        section = saved?.sectionId ?? '';
        subject = saved?.subjectId ?? '';
      } catch {
        // Unreadable or blocked storage: start empty, as before.
      }
    }
    // Audit UX-03. A first visit with nothing remembered starts on the teacher's first own paper.
    if (!sections.some((x) => x.id === section)) {
      const first = ownPapersInOrder(sections, subjects, ownPapers)[0];
      section = first?.sectionId ?? '';
      subject = first?.subjectId ?? '';
    }
    const sec = sections.find((x) => x.id === section);
    if (!sec) return;
    const sub = subjects.find((x) => x.subjectId === subject && x.classLevelId === sec.classLevelId);
    setSectionId(sec.id);
    if (sub) {
      setSubjectId(sub.subjectId);
      autoOpenRef.current = true;
    }
    // Only on arrival: later changes are the teacher's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examTermId]);

  const open = async (opts?: { discard?: boolean }) => {
    if (!sectionId || !subjectId) {
      toast.error('Choose a section and a subject.');
      return;
    }
    // Audit ACAD-05: opening a sheet replaces what is on screen, so what was typed is saved first.
    if (!opts?.discard && sheetRef.current) {
      await settle();
      if (countWaiting() > 0) {
        toast.error(unsavedMessage());
        return;
      }
    }
    try {
      window.localStorage.setItem(lastChoiceKey(examTermId), JSON.stringify({ sectionId, subjectId }));
    } catch {
      // Remembering is a convenience; opening the sheet must not depend on it.
    }
    const seq = ++openSeqRef.current;
    setLoading(true);
    const result = await readMarkEntrySheet(examTermId, sectionId, subjectId);
    if (seq !== openSeqRef.current) return;
    setLoading(false);
    if (result.error || !result.sheet) {
      toast.error(result.error ?? 'Could not open the mark sheet.');
      setSheet(null);
      return;
    }
    const next: Record<string, string> = {};
    const nextAttendance: Record<string, { status: ExamAttendanceStatus; reason: ExamAbsenceReason | null }> = {};
    for (const s of result.sheet.students) {
      for (const [component, mark] of Object.entries(s.marks)) {
        if (mark !== null && mark !== undefined) next[cellKey(s.enrolment_id, component)] = String(mark);
      }
      nextAttendance[s.enrolment_id] = { status: s.attendance_status, reason: s.absence_reason };
    }
    pendingRef.current.clear();
    sendingRef.current = null;
    batchIdRef.current = null;
    if (retryRef.current.timer) clearTimeout(retryRef.current.timer);
    retryRef.current = { timer: null, attempt: 0 };
    setAttendance(nextAttendance);
    setValues(next);
    setErrors({});
    setQueued(0);
    setSaveProblem(null);
    setStatus('');
    setSheet(result.sheet);
  };

  /** A choice made by hand while a sheet is still on its way: that sheet is no longer wanted. */
  const dropOpening = () => {
    openSeqRef.current += 1;
    autoOpenRef.current = false;
    setLoading(false);
  };

  /** Audit UX-03. Save what was typed, then open the next paper without touching the pickers. */
  const openNext = (next: MarkPaper) => {
    leaveSheet(() => {
      openSeqRef.current += 1;
      autoOpenRef.current = true;
      setSectionId(next.sectionId);
      setSubjectId(next.subjectId);
    });
  };

  const discardUnsaved = async () => {
    const n = countWaiting();
    const ok = await ask({
      title: `Discard ${n} unsaved ${n === 1 ? 'mark' : 'marks'}?`,
      description: 'The sheet goes back to what is saved. What you typed and could not be saved is lost.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep trying',
      destructive: true,
    });
    if (ok) await open({ discard: true });
  };

  useEffect(() => {
    if (!autoOpenRef.current || !sectionId || !subjectId) return;
    autoOpenRef.current = false;
    void open();
    // `open` reads the section and subject that were just filled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionId, subjectId]);

  const onCellChange = (enrolmentId: string, component: MarkComponentCode, maxMarks: number, raw: string) => {
    const key = cellKey(enrolmentId, component);
    setValues((prev) => ({ ...prev, [key]: raw }));

    const message = validateMarkCell(raw, maxMarks, sheet?.mark_precision ?? 0);
    setErrors((prev) => {
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
    // AC1: an invalid value is never queued, so nothing is persisted.
    if (message) {
      pendingRef.current.delete(key);
      setQueued(countWaiting());
      return;
    }

    const trimmed = raw.trim();
    pendingRef.current.set(key, {
      enrolmentId,
      component,
      marksObtained: trimmed === '' ? null : Number(trimmed),
    });
    setQueued(countWaiting());
    schedule();
  };

  // FR-I11. Written straight through rather than queued: the refusals matter
  // while the user is still on the row. A non-present status needs a reason
  // code, so the first one that fits the status is sent and the row's own
  // dropdown can then narrow it.
  const onStatusChange = async (enrolmentId: string, status: ExamAttendanceStatus) => {
    const examSubjectId = sheetRef.current?.exam_subject_id;
    if (!examSubjectId) return;
    const reason = status === 'present' ? null : ABSENCE_REASONS_BY_STATUS[status][0]!;
    const previous = attendance[enrolmentId];
    setAttendance((prev) => ({ ...prev, [enrolmentId]: { status, reason } }));

    const result = await setExamAttendance({ examSubjectId, enrolmentId, status, reason });
    if (result.error) {
      setAttendance((prev) => ({ ...prev, [enrolmentId]: previous! }));
      toast.error(result.error);
      return;
    }
    // The database refuses marks for a non-present candidate, so nothing is
    // left in the cells that could be sent later and rejected.
    if (status !== 'present') {
      setValues((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next)) if (key.startsWith(`${enrolmentId}:`)) delete next[key];
        return next;
      });
      for (const key of [...pendingRef.current.keys()]) {
        if (key.startsWith(`${enrolmentId}:`)) pendingRef.current.delete(key);
      }
      // A batch waiting for its retry would be refused for this candidate now.
      if (sendingRef.current && !busyRef.current) {
        const rest = sendingRef.current.cells.filter((c) => c.enrolmentId !== enrolmentId);
        sendingRef.current = rest.length > 0 ? { ...sendingRef.current, cells: rest } : null;
      }
      setQueued(countWaiting());
    }
    setStatus(`Marked ${status}`);
  };

  const onReasonChange = async (enrolmentId: string, reason: ExamAbsenceReason) => {
    const examSubjectId = sheetRef.current?.exam_subject_id;
    const current = attendance[enrolmentId];
    if (!examSubjectId || !current) return;
    setAttendance((prev) => ({ ...prev, [enrolmentId]: { ...current, reason } }));
    const result = await setExamAttendance({ examSubjectId, enrolmentId, status: current.status, reason });
    if (result.error) {
      setAttendance((prev) => ({ ...prev, [enrolmentId]: current }));
      toast.error(result.error);
    }
  };

  // AC3: down the column, not across the row — a teacher marks one paper at a
  // time. An invalid cell holds the focus rather than carrying the mistake on.
  const onCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, component: string, rowIndex: number) => {
    if (e.key !== 'Enter' || !sheet) return;
    e.preventDefault();
    const key = cellKey(sheet.students[rowIndex]!.enrolment_id, component);
    if (errors[key]) return;
    const next = sheet.students[rowIndex + (e.shiftKey ? -1 : 1)];
    if (next) inputsRef.current[cellKey(next.enrolment_id, component)]?.focus();
  };

  return (
    <div className="space-y-6">
      {confirmDialog}
      <section className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="section">Section</Label>
          <select
            id="section"
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={sectionId}
            data-testid="mark-section-select"
            onChange={(e) => {
              const next = e.target.value;
              leaveSheet(() => {
                dropOpening();
                setSectionId(next);
                setSubjectId('');
                setSheet(null);
              });
            }}
          >
            <option value="">Choose a section…</option>
            {ownSections.length > 0 ? (
              <>
                <optgroup label="Your sections" data-testid="mark-own-sections">
                  {ownSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
                {otherSections.length > 0 && (
                  <optgroup label="Other sections">
                    {otherSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            ) : (
              sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))
            )}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="subject">Subject</Label>
          <select
            id="subject"
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={subjectId}
            data-testid="mark-subject-select"
            onChange={(e) => {
              const next = e.target.value;
              leaveSheet(() => {
                dropOpening();
                setSubjectId(next);
                setSheet(null);
              });
            }}
          >
            <option value="">Choose a subject…</option>
            {ownSubjects.length > 0 ? (
              <>
                <optgroup label="Your subjects" data-testid="mark-own-subjects">
                  {ownSubjects.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>
                      {s.subjectName}
                    </option>
                  ))}
                </optgroup>
                {otherSubjects.length > 0 && (
                  <optgroup label="Other subjects">
                    {otherSubjects.map((s) => (
                      <option key={s.subjectId} value={s.subjectId}>
                        {s.subjectName}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            ) : (
              sectionsSubjects.map((s) => (
                <option key={s.subjectId} value={s.subjectId}>
                  {s.subjectName}
                </option>
              ))
            )}
          </select>
        </div>
        <Button variant="outline" disabled={loading} data-testid="open-mark-entry" onClick={() => void open()}>
          {loading ? 'Opening…' : 'Open mark entry'}
        </Button>
        {upNext && (
          <Button variant="outline" className="ml-auto" data-testid="next-mark-paper" onClick={() => openNext(upNext)}>
            Next: {upNext.label}
          </Button>
        )}
      </section>

      {sheet && !sheet.ready && (
        <div className="rounded-md border border-dashed p-4" data-testid="mark-entry-disabled">
          <Table compact className="opacity-50">
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Marks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="text-muted-foreground">—</TableCell>
                <TableCell>
                  <Input aria-label="Marks" disabled placeholder="—" />
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p className="mt-3 text-sm text-destructive" data-testid="mark-entry-pending-message">
            {sheet.message}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            The paper for this subject and term (its maximum marks and parts) is set under{' '}
            <a href="/exams/subjects" className="font-medium underline">
              Exams → Exam subjects
            </a>
            .
          </p>
        </div>
      )}

      {sheet && sheet.ready && (
        <div className="space-y-3 rounded-md border p-4" data-testid="mark-entry-grid">
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <p>
              Total max{' '}
              <span className="font-semibold tabular-nums" data-testid="mark-entry-total-max">
                {sheet.total_max_marks}
              </span>
            </p>
            <p className="text-muted-foreground" data-testid="mark-entry-precision">
              {sheet.mark_precision === 0
                ? 'Whole numbers only'
                : `Up to ${sheet.mark_precision} decimal place${sheet.mark_precision === 1 ? '' : 's'}`}
            </p>
            <p className="ml-auto text-muted-foreground" data-testid="mark-entry-save-status">
              {status}
            </p>
            {queued > 0 && (
              <span
                className="rounded-full border border-dashed px-2 py-0.5 text-xs"
                data-testid="mark-entry-queued-count"
              >
                {queued} waiting
              </span>
            )}
          </div>

          {/* Audit ACAD-05. Marks that could not be saved are never a small grey word in the
              corner: the box stays until every one of them has landed or been discarded. */}
          {saveProblem && queued > 0 && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-md border border-destructive bg-destructive/5 p-3 text-sm"
              data-testid="mark-entry-unsaved-banner"
            >
              <p className="font-medium text-destructive">
                {queued} {queued === 1 ? 'mark is' : 'marks are'} not saved yet.{' '}
                {saveProblem === 'connection'
                  ? 'The connection dropped. This page keeps trying by itself. Keep it open until this box goes away.'
                  : saveProblem}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => void flush()} data-testid="mark-entry-save-now">
                Save now
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void discardUnsaved()} data-testid="mark-entry-discard">
                Discard {queued === 1 ? 'it' : 'them'}
              </Button>
            </div>
          )}

          {/* FR-I17. A window being open is the loudest thing on this screen
              on purpose: the marks under the caret are already signed off, the
              minutes are running, and every keystroke is recorded against the
              request that allowed it. The countdown is decoration — the
              deadline is enforced on every write server-side, so a stale tab
              buys nothing. */}
          {sheet.break_glass && (
            <div
              className="rounded-md border-2 border-destructive p-3 text-sm"
              data-testid="mark-entry-break-glass"
            >
              <p className="font-semibold">
                Break-glass window open — closes in{' '}
                <span data-testid="mark-entry-break-glass-minutes">
                  {unlockMinutesLeft(sheet.break_glass.expires_at) ?? 0}
                </span>{' '}
                min
              </p>
              <p className="mt-1">&ldquo;{sheet.break_glass.reason}&rdquo;</p>
              <p className="mt-1 text-xs text-muted-foreground">
                granted by {sheet.break_glass.approved_by_name ?? 'a Principal'} &middot; every change you make here is
                recorded against this request
              </p>
            </div>
          )}

          {/* FR-I14. Above the grid, because until every script is confirmed
              these are not marks and the grid below has nothing to show for
              them. Reloading the whole sheet after each action is deliberate:
              the reviewed count, can_promote and the cells the promotion fills
              all come from the same round trip, so the screen cannot drift out
              of step with what the server would allow. */}
          {sheet.ocr && (
            <OcrReviewPanel
              job={sheet.ocr}
              students={sheet.students}
              maxMarks={sheet.components.find((c) => c.component === sheet.ocr!.component)?.max_marks ?? 0}
              precision={sheet.mark_precision}
              canEnter={sheet.can_enter}
              onChanged={() => open()}
            />
          )}

          {/* FR-I16 AC2. Read-only because the set was signed off is a
              different fact from read-only because you do not teach it, and
              the second sentence would be a lie on a locked grid. */}
          {sheet.is_locked && !sheet.break_glass ? (
            <p className="text-sm text-destructive" data-testid="mark-entry-locked">
              Approved and locked
              {sheet.lock?.locked_by_name ? ` by ${sheet.lock.locked_by_name}` : ''} — these marks can no longer be
              edited by anyone. A correction needs a break-glass unlock.
            </p>
          ) : (
            !sheet.can_enter && (
              <p className="text-sm text-destructive" data-testid="mark-entry-readonly">
                You do not teach this class subject, so its marks are not shown to you. The subject&rsquo;s teacher
                and the exam office can open them.
              </p>
            )
          )}

          <Table compact>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead data-testid="mark-entry-column-status">
                  Status
                </TableHead>
                {sheet.components.map((c) => (
                  <TableHead key={c.component} data-testid={`mark-entry-column-${c.component}`}>
                    {c.component} (max {c.max_marks} / pass {c.pass_marks})
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sheet.students.length === 0 && (
                <TableRow>
                  <TableCell colSpan={sheet.components.length + 2} className="text-muted-foreground" data-testid="mark-entry-no-candidates">
                    No active enrolments in this section.
                  </TableCell>
                </TableRow>
              )}
              {sheet.students.map((student, rowIndex) => (
                <TableRow key={student.enrolment_id} className="last:border-0">
                  <TableCell className="whitespace-nowrap">
                    <span className="tabular-nums text-muted-foreground">{student.roll_no ?? '—'}</span>{' '}
                    {student.student_name}
                  </TableCell>
                  <TableCell className="align-top">
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      disabled={!sheet.can_enter}
                      aria-label={`${student.student_name} exam status`}
                      data-testid={`mark-status-${rowKey(student)}`}
                      value={attendance[student.enrolment_id]?.status ?? 'present'}
                      onChange={(e) =>
                        void onStatusChange(student.enrolment_id, e.target.value as ExamAttendanceStatus)
                      }
                    >
                      {EXAM_ATTENDANCE_STATUSES.map((s) => (
                        // Only the exam office may grant an exemption or
                        // record a debarment; the RPC refuses either way.
                        <option key={s} value={s} disabled={!sheet.can_exempt && (s === 'exempt' || s === 'debarred')}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {rowStatus(attendance, student.enrolment_id) !== 'present' && (
                      <div className="mt-1 space-y-1">
                        <select
                          className="h-8 rounded-md border bg-background px-2 text-xs"
                          disabled={!sheet.can_enter}
                          aria-label={`${student.student_name} reason`}
                          data-testid={`mark-reason-${rowKey(student)}`}
                          value={attendance[student.enrolment_id]?.reason ?? ''}
                          onChange={(e) =>
                            void onReasonChange(student.enrolment_id, e.target.value as ExamAbsenceReason)
                          }
                        >
                          {ABSENCE_REASONS_BY_STATUS[
                            rowStatus(attendance, student.enrolment_id) as Exclude<ExamAttendanceStatus, 'present'>
                          ].map((r) => (
                            <option key={r} value={r}>
                              {r.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </select>
                        <p className="text-xs font-semibold" data-testid={`mark-symbol-${rowKey(student)}`}>
                          {examReportSymbol(rowStatus(attendance, student.enrolment_id))}
                        </p>
                      </div>
                    )}
                  </TableCell>
                  {sheet.components.map((c) => {
                    const key = cellKey(student.enrolment_id, c.component);
                    const notPresent = rowStatus(attendance, student.enrolment_id) !== 'present';
                    return (
                      <TableCell key={c.component} className="align-top">
                        <Input
                          ref={(el) => {
                            inputsRef.current[key] = el;
                          }}
                          inputMode="decimal"
                          // The database refuses a mark for a candidate who
                          // did not sit the paper; the cell says so first.
                          disabled={!sheet.can_enter || notPresent}
                          aria-invalid={Boolean(errors[key])}
                          aria-label={`${student.student_name} ${c.component}`}
                          data-testid={`mark-cell-${rowKey(student)}-${c.component}`}
                          placeholder={notPresent ? (examReportSymbol(rowStatus(attendance, student.enrolment_id)) ?? '') : `0–${c.max_marks}`}
                          value={values[key] ?? ''}
                          onChange={(e) =>
                            onCellChange(student.enrolment_id, c.component, c.max_marks, e.target.value)
                          }
                          onKeyDown={(e) => onCellKeyDown(e, c.component, rowIndex)}
                          onBlur={() => void flush()}
                        />
                        {errors[key] && (
                          <p
                            className="mt-1 text-xs text-destructive"
                            data-testid={`mark-cell-error-${rowKey(student)}-${c.component}`}
                          >
                            {errors[key]}
                          </p>
                        )}
                        {/* FR-I14. A mark a machine produced is not a mark
                            somebody typed, and the difference belongs in the
                            cell rather than in a tooltip nobody opens. */}
                        {markSourceLabel(student.mark_sources[c.component]) && (
                          <p
                            className="mt-1 text-xs font-medium text-warning"
                            data-testid={`mark-source-badge-${rowKey(student)}-${c.component}`}
                          >
                            {markSourceLabel(student.mark_sources[c.component])}
                          </p>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {upNext && (
            <div className="flex justify-end">
              <Button variant="outline" data-testid="next-mark-paper-below" onClick={() => openNext(upNext)}>
                Next: {upNext.label}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
