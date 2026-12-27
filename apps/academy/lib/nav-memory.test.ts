import { describe, expect, it } from 'vitest';
import { LayoutDashboard } from 'lucide-react';
import type { NavSection } from '@/lib/navigation';
import {
  EMPTY_NAV_MEMORY,
  MAX_PINNED,
  MAX_RECENT,
  isPinned,
  navMemoryKey,
  parseNavMemory,
  recordVisit,
  resolveNavPages,
  setSectionOpen,
  togglePinned,
} from './nav-memory';

describe('nav memory', () => {
  it('is kept per user', () => {
    expect(navMemoryKey('u1')).not.toBe(navMemoryKey('u2'));
  });

  it('reads back what it wrote', () => {
    const memory = { open: ['fees'], pinned: ['/fees/counter'], recent: ['/students', '/fees/counter'], full: true };
    expect(parseNavMemory(JSON.stringify(memory))).toEqual(memory);
  });

  it('treats anything unreadable as empty rather than failing', () => {
    for (const raw of [null, undefined, '', 'not json', '42', 'null', '[]', '{"open":"fees"}', '{"pinned":[1,2,{}]}']) {
      expect(parseNavMemory(raw)).toEqual(EMPTY_NAV_MEMORY);
    }
  });

  it('drops duplicates, non-strings and anything past the limits when reading', () => {
    const many = Array.from({ length: 30 }, (_, i) => `/p${i}`);
    const parsed = parseNavMemory(JSON.stringify({ pinned: ['/a', '/a', 7, '', ...many], recent: many }));
    expect(parsed.pinned).toHaveLength(MAX_PINNED);
    expect(parsed.pinned.slice(0, 2)).toEqual(['/a', '/p0']);
    expect(parsed.recent).toHaveLength(MAX_RECENT);
  });

  it('opens and closes a section without touching the others', () => {
    const opened = setSectionOpen(setSectionOpen(EMPTY_NAV_MEMORY, 'fees', true), 'exams', true);
    expect(opened.open).toEqual(['fees', 'exams']);
    expect(setSectionOpen(opened, 'fees', true).open).toEqual(['exams', 'fees']);
    expect(setSectionOpen(opened, 'fees', false).open).toEqual(['exams']);
    expect(setSectionOpen(opened, 'missing', false).open).toEqual(['fees', 'exams']);
  });

  it('pins, unpins, and refuses a pin when the list is full instead of dropping one', () => {
    let memory = togglePinned(EMPTY_NAV_MEMORY, '/fees/counter');
    expect(isPinned(memory, '/fees/counter')).toBe(true);
    memory = togglePinned(memory, '/fees/counter');
    expect(memory.pinned).toEqual([]);

    for (let i = 0; i < MAX_PINNED; i += 1) memory = togglePinned(memory, `/p${i}`);
    expect(memory.pinned).toHaveLength(MAX_PINNED);
    const full = togglePinned(memory, '/one-too-many');
    expect(full).toBe(memory);
    expect(togglePinned(full, '/p0').pinned).toHaveLength(MAX_PINNED - 1);
  });

  it('keeps recent pages newest first, once each, up to the limit', () => {
    let memory = EMPTY_NAV_MEMORY;
    for (const href of ['/a', '/b', '/a', '/c']) memory = recordVisit(memory, href);
    expect(memory.recent).toEqual(['/c', '/a', '/b']);
    expect(recordVisit(memory, '/c')).toBe(memory);
    for (let i = 0; i < 10; i += 1) memory = recordVisit(memory, `/p${i}`);
    expect(memory.recent).toHaveLength(MAX_RECENT);
    expect(memory.recent[0]).toBe('/p9');
  });

  it('shows only remembered pages that are still in this person\'s menu', () => {
    const sections: NavSection[] = [
      { id: 'fees', label: 'Fees', icon: LayoutDashboard, items: [{ href: '/fees/counter', label: 'Cash Counter' }, { href: '/fees/challans', label: 'Challans' }] },
      { id: 'students', label: 'Students', icon: LayoutDashboard, items: [{ href: '/students', label: 'All Students' }] },
    ];
    // /payroll/runs was pinned while the person was an accountant; their menu no longer has it.
    expect(resolveNavPages(['/students', '/payroll/runs', '/fees/counter'], sections)).toEqual([
      { href: '/students', label: 'All Students', section: 'Students' },
      { href: '/fees/counter', label: 'Cash Counter', section: 'Fees' },
    ]);
    expect(resolveNavPages([], sections)).toEqual([]);
  });
});
