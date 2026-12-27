'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Keep a wide table keyboard-scrollable without adding a tab stop to every small table. */
export function TableScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const sync = () => {
      if (box.scrollWidth > box.clientWidth) box.tabIndex = 0;
      else box.removeAttribute('tabindex');
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} data-table-scroll="" className="relative w-full overflow-x-auto focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </div>
  );
}
