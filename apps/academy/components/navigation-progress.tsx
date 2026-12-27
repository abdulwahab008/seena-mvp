'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import { NAVIGATION_START_EVENT } from '@/lib/navigation-progress';

/** A page that arrives faster than this never shows the bar, so quick clicks do not flicker. */
const SHOW_AFTER_MS = 150;
/** A navigation that ends without the address changing (the same page again) would leave the bar up. */
const GIVE_UP_AFTER_MS = 20_000;

/**
 * A thin bar across the top of the screen while the next page is being fetched.
 *
 * Without it a click on a slow connection appeared to do nothing, and people clicked again
 * (audit finding UX-01). It is a bar rather than a skeleton page on purpose: a skeleton needs the
 * page to be streamed, and a streamed page can no longer answer "moved" or "not found" properly,
 * which this app's redirects and access checks rely on.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  useEffect(() => {
    const onStart = () => {
      clearTimers();
      timers.current.push(
        setTimeout(() => setPhase('running'), SHOW_AFTER_MS),
        setTimeout(() => setPhase('idle'), GIVE_UP_AFTER_MS),
      );
    };
    window.addEventListener(NAVIGATION_START_EVENT, onStart);
    return () => {
      window.removeEventListener(NAVIGATION_START_EVENT, onStart);
      clearTimers();
    };
  }, []);

  // The address changed, so the new page is on screen: fill the bar and fade it out.
  useEffect(() => {
    clearTimers();
    setPhase((current) => (current === 'running' ? 'done' : 'idle'));
    timers.current.push(setTimeout(() => setPhase('idle'), 300));
  }, [pathname, search]);

  if (phase === 'idle') return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      aria-busy={phase === 'running'}
      data-testid="navigation-progress"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px]"
    >
      <div className={cn('h-full bg-primary', phase === 'running' ? 'animate-nav-progress' : 'w-full opacity-0 transition-opacity duration-300')} />
    </div>
  );
}
