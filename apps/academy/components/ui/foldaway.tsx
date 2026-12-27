'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A part of a page that is used now and then (a set-up form on a page of daily work), folded under
 * its title until asked for. `startOpen` is read once: a page that reloads its data after a save
 * does not snap the part shut while someone is still using it.
 */
export function Foldaway({
  title,
  hint,
  startOpen = false,
  className,
  children,
  ...props
}: Omit<React.DetailsHTMLAttributes<HTMLDetailsElement>, 'title'> & { title: React.ReactNode; hint?: React.ReactNode; startOpen?: boolean }) {
  const [open, setOpen] = React.useState(startOpen);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={cn('group rounded-lg border bg-card', className)} {...props}>
      <summary className="flex cursor-pointer select-none list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <span>
          {title}
          {hint ? <span className="ms-2 font-normal text-muted-foreground">{hint}</span> : null}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t p-4">{children}</div>
    </details>
  );
}
