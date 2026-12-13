// Words for the states and reasons the retention functions store (audit HR-03).

export const RUN_STATE: Record<string, { label: string; variant: 'outline' | 'success' | 'warning' | 'info' | 'destructive' | 'default' }> = {
  awaiting_approval: { label: 'waiting for approval', variant: 'warning' },
  running: { label: 'approved', variant: 'info' },
  done: { label: 'done', variant: 'success' },
  failed: { label: 'failed', variant: 'destructive' },
  expired: { label: 'lapsed', variant: 'outline' },
  cancelled: { label: 'cancelled', variant: 'outline' },
};

export const CATEGORY: Record<string, string> = {
  student_identity: 'Student identifiers (B-Form, photo)',
  student_name_gr: 'Student name and GR number',
  guardian_contact: 'Guardian contact details',
  fee_ledger: 'Fee history entries',
};

/** Why an item is kept, or was passed over, in words a school can act on. */
export function reasonLabel(reason: string | null | undefined): string {
  if (!reason) return '';
  if (reason === 'legal_hold') return 'on legal hold';
  if (reason === 'purge_hold') return 'flagged to be kept';
  if (reason === 'issued_certificate_register') return 'named on an issued certificate';
  if (reason === 'no_longer_due') return 'no longer due (for example, the student came back)';
  if (reason === 'cancelled') return 'the list was cancelled';
  if (reason === 'lapsed') return 'the list lapsed';
  if (reason.startsWith('error')) return 'could not be removed; it will be on the next list';
  return reason;
}

/** What happened, or will happen, to one item. */
export function actionLabel(action: string | null | undefined): string {
  switch (action) {
    case 'pending':
      return 'to remove';
    case 'dry_run':
      return 'would be removed';
    case 'exempt':
      return 'kept';
    case 'skipped':
      return 'not removed';
    case 'null_out':
    case 'pseudonymise':
    case 'delete':
      return 'removed';
    default:
      return '';
  }
}

export function fmtDate(value: string | null | undefined): string {
  if (!value) return '';
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' });
}

/** Whether a stored moment has passed. A list that was not approved in time can no longer be approved. */
export function isPast(value: string | null | undefined): boolean {
  return Boolean(value) && new Date(value as string).getTime() <= Date.now();
}
