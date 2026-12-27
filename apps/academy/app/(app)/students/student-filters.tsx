'use client';

import { useState, type ReactNode } from 'react';

export function StudentFilters({ active, children }: { active: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(active);
  return (
    <>
      <button
        type="button"
        className="min-h-11 text-sm font-medium text-primary md:hidden"
        aria-controls="student-list-filters"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Hide filters' : active ? 'Show active filters' : 'Filter by class, gender or status'}
      </button>
      <div id="student-list-filters" className={`${expanded ? 'flex' : 'hidden'} flex-wrap items-end gap-2 md:flex`}>
        {children}
      </div>
    </>
  );
}
