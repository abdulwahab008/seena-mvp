// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_TABS_IN_ROW, splitTabs } from './section-tabs';

const tabs = Array.from({ length: 8 }, (_, i) => ({ href: `/t${i}`, label: `Tab ${i}` }));

describe('splitTabs', () => {
  it('leaves a short row alone', () => {
    expect(splitTabs(tabs.slice(0, 5), '/t0')).toEqual({ row: tabs.slice(0, 5), more: [] });
  });

  it('puts the rest of a long row under More, and keeps the open page in the row', () => {
    const first = splitTabs(tabs, '/t1');
    expect(first.row).toHaveLength(MAX_TABS_IN_ROW - 1);
    expect(first.more.map((t) => t.href)).toEqual(['/t4', '/t5', '/t6', '/t7']);
    const deep = splitTabs(tabs, '/t6');
    expect(deep.row.map((t) => t.href)).toEqual(['/t0', '/t1', '/t2', '/t6']);
    expect(deep.more.map((t) => t.href)).toEqual(['/t3', '/t4', '/t5', '/t7']);
  });
});
