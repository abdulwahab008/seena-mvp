import { formatDatePk, formatTimePk } from '@/lib/dates';

type OutboxRow = { status: string; scheduled_at: string; metadata: Record<string, unknown> | null };

/**
 * The plain sentence the Outbox shows under a status when a message was deliberately not sent,
 * or is being held back. The database records the reason when it hands messages to the sender
 * (claim_message_batch); without this line "cancelled" and "queued" explained nothing.
 */
export function outboxNote(m: OutboxRow, now: Date = new Date()): string | null {
  const meta = m.metadata ?? {};
  if (m.status === 'cancelled' && meta.skip_reason === 'opted_out') return 'Not sent: this recipient opted out';
  if (m.status !== 'queued') return null;
  const due = new Date(m.scheduled_at);
  if (Number.isNaN(due.getTime()) || due <= now) return null;
  const when = `${formatDatePk(m.scheduled_at)}, ${formatTimePk(m.scheduled_at)}`;
  return meta.held_for === 'quiet_hours' ? `Held for quiet hours until ${when}` : `Will be sent ${when}`;
}
