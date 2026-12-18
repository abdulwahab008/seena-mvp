'use client';

import * as React from 'react';
import Link from '@/components/app-link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NAV_SECTIONS, activeTabHref, findActiveItem, navSectionsForRole, type NavTab } from '@/lib/navigation';
import { visibleNavSections, type FeatureSet } from '@/lib/features';

/** More tabs than this and the rest go under "More": a long row ran off the screen and nobody read its end. */
export const MAX_TABS_IN_ROW = 5;

/** The tabs drawn in the row and the ones under "More". The open page always stays in the row. */
export function splitTabs(tabs: NavTab[], current: string): { row: NavTab[]; more: NavTab[] } {
  if (tabs.length <= MAX_TABS_IN_ROW) return { row: tabs, more: [] };
  const row = tabs.slice(0, MAX_TABS_IN_ROW - 1);
  const open = tabs.find((t) => t.href === current);
  if (open && !row.includes(open)) row[row.length - 1] = open;
  return { row, more: tabs.filter((t) => !row.includes(t)) };
}

const tabClass = (active: boolean) =>
  cn(
    '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors',
    active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
  );

/** The tab bar for a sidebar item that groups several pages, shown above whichever of them is open. */
export function SectionTabs({ role, features, actsAs }: { role?: string; features?: FeatureSet; actsAs?: readonly string[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const more = React.useRef<HTMLDetailsElement>(null);
  const forRole = navSectionsForRole(NAV_SECTIONS, role, actsAs);
  const item = findActiveItem(pathname, features ? visibleNavSections(forRole, features) : forRole);
  if (!item?.tabs || item.tabs.length < 2) return null;
  const current = activeTabHref(item, pathname);
  if (!current) return null;
  const split = splitTabs(item.tabs, current);

  return (
    <div className="mb-6 print:hidden">
      {/* A phone has no room for a row of tabs: one dropdown names the page and lists the others. */}
      <label className="block sm:hidden">
        <span className="sr-only">{item.label} pages</span>
        <select value={current} onChange={(e) => router.push(e.target.value)} data-testid="section-tabs-select">
          {item.tabs.map((t) => (
            <option key={t.href} value={t.href}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <nav aria-label={`${item.label} pages`} className="hidden items-end gap-1 border-b sm:flex">
        {split.row.map((t) => (
          <Link key={t.href} href={t.href} aria-current={t.href === current ? 'page' : undefined} className={tabClass(t.href === current)}>
            {t.label}
          </Link>
        ))}
        {split.more.length > 0 && (
          <details ref={more} className="relative" data-testid="section-tabs-more">
            <summary className={cn(tabClass(false), 'flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden')}>
              More <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </summary>
            <ul className="absolute end-0 z-20 mt-1 min-w-48 rounded-md border bg-popover py-1 shadow-md">
              {split.more.map((t) => (
                <li key={t.href}>
                  <Link
                    href={t.href}
                    onClick={() => more.current?.removeAttribute('open')}
                    className="block px-3 py-2 text-sm text-foreground hover:bg-muted"
                  >
                    {t.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
      </nav>
    </div>
  );
}
