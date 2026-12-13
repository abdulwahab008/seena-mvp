// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { APPROVAL_QUEUES, buildInbox, inboxTotal, waitingSince } from './approvals';

const APP_DIR = path.resolve(__dirname, '../app/(app)');

describe('approval queues', () => {
  it('each open a screen that exists', () => {
    for (const q of APPROVAL_QUEUES) {
      const route = q.href.split('#')[0]!;
      expect(existsSync(path.join(APP_DIR, route, 'page.tsx')), `${q.key} → ${route}`).toBe(true);
    }
  });

  it('have one entry per key', () => {
    expect(new Set(APPROVAL_QUEUES.map((q) => q.key)).size).toBe(APPROVAL_QUEUES.length);
  });
});

describe('buildInbox', () => {
  it('keeps only the queues the database returned, in display order', () => {
    const inbox = buildInbox([
      { queue: 'expense_voucher', waiting: 2, oldest_at: '2026-12-01T04:00:00Z' },
      { queue: 'staff_leave', waiting: 0, oldest_at: null },
    ]);
    expect(inbox.map((e) => e.key)).toEqual(['staff_leave', 'expense_voucher']);
    expect(inbox[1]).toMatchObject({ label: 'Expense vouchers', href: '/expenses/approvals', waiting: 2, oldestAt: '2026-12-01T04:00:00Z' });
    expect(inboxTotal(inbox)).toBe(2);
  });

  it('ignores a queue it does not know and survives no rows at all', () => {
    expect(buildInbox([{ queue: 'something_new', waiting: 9, oldest_at: null }])).toEqual([]);
    expect(buildInbox(null)).toEqual([]);
    expect(inboxTotal([])).toBe(0);
  });
});

describe('waitingSince', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  it('says how long the oldest item has waited', () => {
    expect(waitingSince('2026-12-10T05:00:00Z', now)).toBe('since today');
    expect(waitingSince('2026-12-09T09:00:00Z', now)).toBe('since yesterday');
    expect(waitingSince('2026-12-05T09:00:00Z', now)).toBe('for 5 days');
  });
  it('says nothing when it does not know', () => {
    expect(waitingSince(null, now)).toBeNull();
    expect(waitingSince('not a date', now)).toBeNull();
  });
});
