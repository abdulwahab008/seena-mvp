// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { outboxNote } from './outbox-note';

const now = new Date('2027-01-10T17:00:00Z'); // 22:00 in Karachi
const later = '2027-01-11T03:00:00Z'; // 08:00 the next morning in Karachi

describe('outboxNote', () => {
  it('says why a message was not sent', () => {
    expect(outboxNote({ status: 'cancelled', scheduled_at: later, metadata: { skip_reason: 'opted_out' } }, now)).toBe('Not sent: this recipient opted out');
  });
  it('says when a held reminder will go', () => {
    const note = outboxNote({ status: 'queued', scheduled_at: later, metadata: { held_for: 'quiet_hours' } }, now);
    expect(note).toMatch(/^Held for quiet hours until /);
    expect(note).toMatch(/8:00/);
  });
  it('says when a scheduled message will go', () => {
    expect(outboxNote({ status: 'queued', scheduled_at: later, metadata: {} }, now)).toMatch(/^Will be sent /);
  });
  it('says nothing for a message that is simply waiting its turn, sent, or cancelled by hand', () => {
    expect(outboxNote({ status: 'queued', scheduled_at: '2027-01-10T16:59:00Z', metadata: { held_for: 'quiet_hours' } }, now)).toBeNull();
    expect(outboxNote({ status: 'delivered', scheduled_at: later, metadata: { held_for: 'quiet_hours' } }, now)).toBeNull();
    expect(outboxNote({ status: 'cancelled', scheduled_at: later, metadata: null }, now)).toBeNull();
    expect(outboxNote({ status: 'queued', scheduled_at: 'not a date', metadata: {} }, now)).toBeNull();
  });
});
