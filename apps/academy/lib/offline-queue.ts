// FR-G05: the device-side half of offline attendance capture.
//
// Deliberately localStorage, not IndexedDB and not a service worker. The
// user story is a teacher who marks the register in a classroom with no
// signal and walks to the staff room — one open tab, minutes apart, a
// payload of a few kB. localStorage covers exactly that in a few dozen
// synchronous lines with no new dependency, and Playwright can drive it
// end to end via context.setOffline(). What it does NOT do, and is not
// claimed to: survive a hard reload while still offline. Without a
// service worker there is no cached app shell, so a refresh with no
// network shows the browser's own offline page. The queued registers
// themselves survive that (they are in localStorage, not memory) and
// upload once the page is loaded again online — but the teacher cannot
// keep marking until then.
//
// Every function here takes its store explicitly so the queue is unit
// testable without a DOM, and so nothing in this module touches window.
// The screens pass storeFor(window.localStorage, userId): one queue per person.

export type QueuedMark = { enrolmentId: string; status: string; arrivalTime?: string };

export type QueuedRegister = {
  // Doubles as the server's idempotency key: it is minted once, at
  // capture time, and reused on every retry — that reuse is what makes
  // the exactly-once guarantee in rpc_bulk_mark_attendance() reachable.
  idempotencyKey: string;
  sectionId: string;
  attendanceDate: string;
  exceptions: QueuedMark[];
  capturedAt: string;
  attempts: number;
  lastError: string | null;
};

export interface QueueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const OFFLINE_QUEUE_KEY = 'seena.attendance.offline-queue.v1';

/**
 * One person's own queue on a shared device.
 *
 * A staff-room computer or a school phone is used by several people. The queues (this one and the
 * boarding queue in lib/transport/boarding-queue.ts) used to be one list per device, so the next
 * person to sign in uploaded what the previous person had captured, under their own name. Wrapped
 * in this, each person's queue lives under its own key. What somebody else captured stays where it
 * is, untouched, until that person signs in on the device again.
 *
 * A queue saved before this change has no owner. It goes to whoever opens the screen first, once,
 * which is what used to happen to every queue.
 */
export function storeFor(store: QueueStore, userId: string): QueueStore {
  const own = (key: string) => `${key}:${userId}`;
  return {
    getItem(key) {
      const mine = store.getItem(own(key));
      if (mine !== null) return mine;
      const unowned = store.getItem(key);
      if (unowned === null || unowned === '[]') return null;
      store.setItem(own(key), unowned);
      store.setItem(key, '[]');
      return unowned;
    },
    setItem(key, value) {
      store.setItem(own(key), value);
    },
  };
}

/** How many captures other people have left waiting on this device, so the screen can say so. */
export function waitingForOthers(storage: { length: number; key(index: number): string | null; getItem(key: string): string | null }, queueKey: string, userId: string): number {
  let waiting = 0;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(`${queueKey}:`) || key === `${queueKey}:${userId}`) continue;
    try {
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
      if (Array.isArray(parsed)) waiting += parsed.length;
    } catch {
      // Someone else's unreadable queue is not this person's to count or repair.
    }
  }
  return waiting;
}

export function readQueue(store: QueueStore): QueuedRegister[] {
  const raw = store.getItem(OFFLINE_QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedRegister[]) : [];
  } catch {
    // A corrupted queue is unrecoverable either way — an empty queue at
    // least keeps the register screen usable instead of throwing on load.
    return [];
  }
}

function writeQueue(store: QueueStore, entries: QueuedRegister[]): QueuedRegister[] {
  store.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(entries));
  return entries;
}

export function queueDepth(store: QueueStore): number {
  return readQueue(store).length;
}

// One queued submission per (section, date): re-submitting the same
// register while still offline replaces the earlier capture rather than
// stacking a second one the server would have to reconcile. The new
// entry carries a new idempotency key because it is genuinely a new
// submission — the one it replaces was never sent.
export function enqueue(
  store: QueueStore,
  entry: Omit<QueuedRegister, 'attempts' | 'lastError'>
): QueuedRegister[] {
  const rest = readQueue(store).filter(
    (e) => !(e.sectionId === entry.sectionId && e.attendanceDate === entry.attendanceDate)
  );
  return writeQueue(store, [...rest, { ...entry, attempts: 0, lastError: null }]);
}

export function dequeue(store: QueueStore, idempotencyKey: string): QueuedRegister[] {
  return writeQueue(
    store,
    readQueue(store).filter((e) => e.idempotencyKey !== idempotencyKey)
  );
}

export function recordAttempt(store: QueueStore, idempotencyKey: string, error: string | null): QueuedRegister[] {
  return writeQueue(
    store,
    readQueue(store).map((e) =>
      e.idempotencyKey === idempotencyKey ? { ...e, attempts: e.attempts + 1, lastError: error } : e
    )
  );
}

export type SyncOutcome =
  | { kind: 'applied'; saved: number }
  | { kind: 'rejected_locked'; correctionsRequested: number }
  | { kind: 'rejected_stale' }
  | { kind: 'failed'; retryable: boolean; error: string };

export type FlushReport = {
  applied: number;
  locked: number;
  stale: number;
  // Rejected by the server for a reason no retry can change, so no longer
  // queued — the caller must surface these or the capture vanishes.
  dropped: string[];
  // Still queued after failing to reach the server; the next flush retries.
  retrying: number;
  remaining: number;
};

// Drains the queue oldest-first, one at a time — order matters, since two
// captures for the same date must reach the server in the order they were
// made for rpc_bulk_mark_attendance()'s stale check to mean anything.
//
// Every outcome the SERVER produced is terminal and dequeues, including
// its two rejections: a rejected_locked submission has already been
// turned into correction requests server-side (nothing is lost by
// dropping the queue entry), and a rejected_stale one has been
// definitively superseded. Only a failure to reach the server at all is
// retried, with the same idempotency key, on the next flush.
export async function flushQueue(
  store: QueueStore,
  send: (entry: QueuedRegister) => Promise<SyncOutcome>
): Promise<FlushReport> {
  const report: FlushReport = { applied: 0, locked: 0, stale: 0, dropped: [], retrying: 0, remaining: 0 };

  for (const entry of readQueue(store)) {
    const outcome = await send(entry);
    if (outcome.kind === 'failed' && outcome.retryable) {
      recordAttempt(store, entry.idempotencyKey, outcome.error);
      report.retrying += 1;
      continue;
    }
    dequeue(store, entry.idempotencyKey);
    if (outcome.kind === 'applied') report.applied += 1;
    else if (outcome.kind === 'rejected_locked') report.locked += 1;
    else if (outcome.kind === 'rejected_stale') report.stale += 1;
    else report.dropped.push(outcome.error);
  }

  report.remaining = queueDepth(store);
  return report;
}
