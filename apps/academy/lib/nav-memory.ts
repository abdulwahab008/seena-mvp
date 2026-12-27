import type { NavSection } from '@/lib/navigation';

/**
 * What the menu remembers for one person on one device (audit UX-02): which sections they left
 * open, the pages they pinned, and the pages they opened last. It is kept in the browser's local
 * storage under the user's id, so two people sharing an office computer do not see each other's.
 *
 * Presentation only. Nothing here grants access: a remembered page the role can no longer see is
 * simply not shown (see `resolveNavPages`).
 */
export type NavMemory = {
  /** Ids of the sections left open. The section of the current page is always open as well. */
  open: string[];
  /** Hrefs of pinned sidebar pages, in the order they were pinned. */
  pinned: string[];
  /** Hrefs of the sidebar pages opened last, newest first. */
  recent: string[];
  /** True once the person has asked for the full menu in place of the short one. */
  full: boolean;
};

export const EMPTY_NAV_MEMORY: NavMemory = { open: [], pinned: [], recent: [], full: false };

export const MAX_PINNED = 8;
export const MAX_RECENT = 6;
/** More open sections than the menu has is a sign of stale ids; keep the list bounded. */
const MAX_OPEN = 40;

export const navMemoryKey = (userId: string): string => `classora.nav.v1.${userId}`;

const strings = (value: unknown, max: number): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 200))].slice(0, max) : [];

/** Reads what was stored. Anything unreadable (hand-edited, from an older version) is an empty memory, never an error. */
export function parseNavMemory(raw: string | null | undefined): NavMemory {
  if (!raw) return EMPTY_NAV_MEMORY;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof NavMemory, unknown>> | null;
    if (!value || typeof value !== 'object') return EMPTY_NAV_MEMORY;
    return { open: strings(value.open, MAX_OPEN), pinned: strings(value.pinned, MAX_PINNED), recent: strings(value.recent, MAX_RECENT), full: value.full === true };
  } catch {
    return EMPTY_NAV_MEMORY;
  }
}

export function setSectionOpen(memory: NavMemory, sectionId: string, open: boolean): NavMemory {
  const others = memory.open.filter((id) => id !== sectionId);
  return { ...memory, open: (open ? [...others, sectionId] : others).slice(-MAX_OPEN) };
}

export const isPinned = (memory: NavMemory, href: string): boolean => memory.pinned.includes(href);

/** Pins the page, or unpins it if it is pinned. A full list refuses a new pin rather than dropping an old one. */
export function togglePinned(memory: NavMemory, href: string): NavMemory {
  if (isPinned(memory, href)) return { ...memory, pinned: memory.pinned.filter((h) => h !== href) };
  if (memory.pinned.length >= MAX_PINNED) return memory;
  return { ...memory, pinned: [...memory.pinned, href] };
}

/** Puts the page at the front of the recent list. Returns the same object when nothing changes, so callers can skip a write. */
export function recordVisit(memory: NavMemory, href: string): NavMemory {
  if (memory.recent[0] === href) return memory;
  return { ...memory, recent: [href, ...memory.recent.filter((h) => h !== href)].slice(0, MAX_RECENT) };
}

export type NavPage = { href: string; label: string; section: string };

/**
 * Turns remembered hrefs into menu pages, keeping their order. `sections` is the menu as this
 * person sees it today (already filtered by role and by the school's modules), so a page that was
 * pinned before a role change or before a module was switched off drops out by itself.
 */
export function resolveNavPages(hrefs: readonly string[], sections: readonly NavSection[]): NavPage[] {
  const byHref = new Map<string, NavPage>();
  for (const section of sections) {
    for (const item of section.items) {
      if (!byHref.has(item.href)) byHref.set(item.href, { href: item.href, label: item.label, section: section.label });
    }
  }
  return hrefs.flatMap((href) => byHref.get(href) ?? []);
}
