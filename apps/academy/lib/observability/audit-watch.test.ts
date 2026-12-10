import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => ({ alerts: [] as { key: string; title: string; fields: Record<string, unknown> }[], logs: [] as { level: string; event: string }[] }));
vi.mock('./alert', () => ({
  sendAlert: vi.fn(async (key: string, title: string, fields: Record<string, unknown>) => {
    sent.alerts.push({ key, title, fields });
    return true;
  }),
}));
vi.mock('./log', () => ({
  logEvent: vi.fn((level: string, event: string) => {
    sent.logs.push({ level, event });
  }),
}));

import { watchAuditChain } from './audit-watch';

beforeEach(() => {
  sent.alerts.length = 0;
  sent.logs.length = 0;
});

describe('audit chain watch', () => {
  it('says nothing when the database reports no problem', async () => {
    expect(await watchAuditChain([])).toEqual({ broken: 0, waiting: 0, alerted: false });
    expect(sent.alerts).toHaveLength(0);
    expect(sent.logs).toHaveLength(0);
  });

  it('raises its own alert for a broken chain, with the reason and without school ids in the message', async () => {
    const result = await watchAuditChain([
      { problem: 'broken', tenant_id: 'b-school', detail: 'row_hash does not match this row\'s own stored fields' },
      { problem: 'broken', tenant_id: 'a-school', detail: '1 row(s) are missing from the chain before this one (positions 5 to 5)' },
    ]);
    expect(result).toEqual({ broken: 2, waiting: 0, alerted: true });
    expect(sent.alerts).toHaveLength(1);
    expect(sent.alerts[0]!.title).toBe('The audit log of 2 schools failed its integrity check');
    expect(sent.alerts[0]!.fields.first).toContain('row_hash does not match');
    expect(JSON.stringify([sent.alerts[0]!.title, sent.alerts[0]!.fields])).not.toContain('a-school');
    expect(sent.logs).toEqual([{ level: 'error', event: 'audit_chain_broken' }]);
  });

  it('keys the alert on the set of schools, so a new break is announced even inside the quiet window', async () => {
    await watchAuditChain([{ problem: 'broken', tenant_id: 's1', detail: 'x' }]);
    await watchAuditChain([{ problem: 'broken', tenant_id: 's2', detail: 'x' }, { problem: 'broken', tenant_id: 's1', detail: 'x' }]);
    expect(sent.alerts.map((a) => a.key)).toEqual(['audit-broken:s1', 'audit-broken:s1,s2']);
  });

  it('raises a separate alert when rows are not being linked', async () => {
    const result = await watchAuditChain([{ problem: 'waiting', tenant_id: 's1', detail: '12 audit rows waiting since 2026-12-10 09:00 UTC' }]);
    expect(result).toEqual({ broken: 0, waiting: 1, alerted: true });
    expect(sent.alerts).toHaveLength(1);
    expect(sent.alerts[0]!.key).toBe('audit-waiting');
    expect(sent.alerts[0]!.title).toBe('Audit rows of 1 school are not being linked');
    expect(sent.logs).toEqual([{ level: 'warn', event: 'audit_chain_waiting' }]);
  });

  it('raises both when both happen', async () => {
    const result = await watchAuditChain([
      { problem: 'waiting', tenant_id: 's1', detail: 'w' },
      { problem: 'broken', tenant_id: 's2', detail: 'b' },
    ]);
    expect(result).toEqual({ broken: 1, waiting: 1, alerted: true });
    expect(sent.alerts.map((a) => a.key)).toEqual(['audit-broken:s2', 'audit-waiting']);
  });
});
