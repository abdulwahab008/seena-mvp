'use client';

import * as React from 'react';
import { EMPTY_NAV_MEMORY, navMemoryKey, parseNavMemory, type NavMemory } from '@/lib/nav-memory';

/**
 * The menu's memory for the signed-in person, read from and written to local storage (see
 * `nav-memory.ts`). The fixed sidebar and the phone drawer are two copies of the same menu on one
 * page, so they share one store here: a pin made in one shows in the other at once, and neither
 * overwrites the other with a stale copy.
 */
const listeners = new Set<() => void>();
let cache: { key: string; raw: string | null; value: NavMemory } | null = null;

function load(key: string): NavMemory {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    // Storage switched off (some private windows): remember for this page view only.
    return cache?.key === key ? cache.value : EMPTY_NAV_MEMORY;
  }
  if (cache && cache.key === key && cache.raw === raw) return cache.value;
  cache = { key, raw, value: parseNavMemory(raw) };
  return cache.value;
}

function save(key: string, value: NavMemory) {
  const raw = JSON.stringify(value);
  cache = { key, raw, value };
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Full or switched-off storage must never break the menu.
  }
  listeners.forEach((notify) => notify());
}

const serverSnapshot = () => EMPTY_NAV_MEMORY;

export function useNavMemory(userId: string | undefined): [NavMemory, (change: (memory: NavMemory) => NavMemory) => void] {
  const key = userId ? navMemoryKey(userId) : null;

  const subscribe = React.useCallback(
    (notify: () => void) => {
      listeners.add(notify);
      // Another tab of the same person changed the menu.
      const onStorage = (e: StorageEvent) => {
        if (e.key === key) notify();
      };
      window.addEventListener('storage', onStorage);
      return () => {
        listeners.delete(notify);
        window.removeEventListener('storage', onStorage);
      };
    },
    [key],
  );

  // The server renders the menu with nothing remembered; the stored state is applied right after
  // the page becomes interactive, so the two never disagree while React is attaching.
  const memory = React.useSyncExternalStore(subscribe, () => (key ? load(key) : EMPTY_NAV_MEMORY), serverSnapshot);

  const update = React.useCallback(
    (change: (memory: NavMemory) => NavMemory) => {
      if (!key) return;
      const current = load(key);
      const next = change(current);
      if (next !== current) save(key, next);
    },
    [key],
  );

  return [memory, update];
}
