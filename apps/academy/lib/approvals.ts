/**
 * The approvals inbox (audit UX-04): every queue where a request waits for someone's decision, with
 * the screen it is decided on. The counts come from the database function `approvals_inbox()`, which
 * returns only the queues the signed-in person can decide and only the items that are theirs to act
 * on; this file gives each queue its name and its place.
 */
export type ApprovalQueue = {
  /** The key `approvals_inbox()` returns. */
  key: string;
  label: string;
  /** What is waiting, in the words of the person who decides. */
  what: string;
  /** The screen the decision is taken on. Concessions have no list of their own: the inbox lists them. */
  href: string;
};

/** In the order they are shown: people first, then money, then exams and the rest. */
export const APPROVAL_QUEUES: readonly ApprovalQueue[] = [
  { key: 'staff_leave', label: 'Staff leave', what: 'Leave applications from staff', href: '/leave' },
  { key: 'student_leave', label: 'Student leave', what: 'Leave requests sent by parents', href: '/attendance/student-leaves' },
  { key: 'attendance_correction', label: 'Attendance corrections', what: 'Requests to change a saved register', href: '/attendance/corrections' },
  { key: 'substitution_review', label: 'Cover to review', what: 'Cover arranged for a leave that was then cancelled', href: '/academic-setup/substitutions' },
  { key: 'bonafide_request', label: 'Bonafide certificates', what: 'Certificates parents asked for', href: '/certificates/requests' },
  { key: 'guardian_claim', label: 'Parent portal claims', what: 'Parents asking for access to a child that could not be matched by itself', href: '/admissions/guardian-claims' },
  { key: 'campus_transfer', label: 'Campus transfers', what: 'Students asking to move to your campus', href: '/students/transfers' },
  { key: 'transport_request', label: 'Transport requests', what: 'Requests to join, change or leave a route', href: '/transport/requests' },
  { key: 'mess_off', label: 'Hostel mess-off', what: 'Boarders asking to stop meals for some days', href: '/hostel/mess' },
  { key: 'concession_award', label: 'Fee concessions', what: 'Concessions proposed for a student', href: '/approvals#concessions' },
  { key: 'fee_plan_override', label: 'Fee amount changes', what: 'A different fee amount proposed for one student', href: '/fees/student-fees' },
  { key: 'fee_write_off', label: 'Bad-debt write-offs', what: 'Dues a principal has asked to write off', href: '/fees/commitments' },
  { key: 'fee_settlement', label: 'Withdrawal settlements', what: 'Final accounts of students who are leaving', href: '/fees/settlements' },
  { key: 'deposit_refund', label: 'Deposit refunds', what: 'Security deposits ready to be refunded', href: '/fees/no-dues' },
  { key: 'expense_voucher', label: 'Expense vouchers', what: 'Payments within your approval limit', href: '/expenses/approvals' },
  { key: 'petty_cash', label: 'Petty cash top-ups', what: 'Cash counts asking for the float to be refilled', href: '/expenses/petty-cash' },
  { key: 'purchase_requisition', label: 'Purchase requisitions', what: 'Requests to buy, at your approval level', href: '/purchasing' },
  { key: 'payroll_run', label: 'Payroll runs', what: 'Monthly payroll waiting to be approved', href: '/payroll/runs' },
  { key: 'staff_loan', label: 'Staff loans and advances', what: 'Loans and advances entered for staff, before any money leaves', href: '/payroll/loans' },
  { key: 'mark_unlock', label: 'Mark unlocks', what: 'Requests to reopen marks that were signed off', href: '/exams/unlocks' },
  { key: 'result_recheck', label: 'Result re-checks', what: 'Papers to be checked again', href: '/exams/rechecks' },
  { key: 'parent_note', label: 'Notes for parents', what: 'Teachers’ notes that need your approval before parents see them', href: '/staff/remarks' },
  { key: 'staff_qualification', label: 'Staff qualifications', what: 'Qualifications staff added, to be verified', href: '/staff/qualifications' },
];

export type InboxRow = { queue: string; waiting: number; oldest_at: string | null };
export type InboxEntry = ApprovalQueue & { waiting: number; oldestAt: string | null };

/**
 * The person's inbox in display order. A queue the database did not return is not theirs to decide
 * and is left out; a key this file does not know (a newer database) is ignored rather than shown raw.
 */
export function buildInbox(rows: readonly InboxRow[] | null | undefined): InboxEntry[] {
  const byKey = new Map((rows ?? []).map((r) => [r.queue, r]));
  return APPROVAL_QUEUES.flatMap((q) => {
    const row = byKey.get(q.key);
    return row ? [{ ...q, waiting: Math.max(0, Number(row.waiting) || 0), oldestAt: row.oldest_at }] : [];
  });
}

export const inboxTotal = (entries: readonly InboxEntry[]): number => entries.reduce((sum, e) => sum + e.waiting, 0);

const DAY_MS = 24 * 60 * 60 * 1000;

/** "since today", "since yesterday", "for 5 days": how long the oldest item has waited. Null when unknown. */
export function waitingSince(oldestAt: string | null, now: Date = new Date()): string | null {
  if (!oldestAt) return null;
  const then = new Date(oldestAt).getTime();
  if (Number.isNaN(then)) return null;
  const days = Math.floor((now.getTime() - then) / DAY_MS);
  if (days <= 0) return 'since today';
  if (days === 1) return 'since yesterday';
  return `for ${days} days`;
}
