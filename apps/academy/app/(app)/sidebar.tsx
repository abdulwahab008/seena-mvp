'use client';

import * as React from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Search } from 'lucide-react';
import { BrandMark } from '@/components/brand';
import { cn } from '@/lib/utils';
import { NAV_SECTIONS, arrangeNav, findActiveItem, navSectionsForRole, type NavSection, type NavState } from '@/lib/navigation';

type ActiveItem = ReturnType<typeof findActiveItem>;
import { visibleNavSections, type FeatureSet } from '@/lib/features';

function SectionGroup({
  section,
  pathname,
  active,
  onNavigate,
}: {
  section: NavSection;
  pathname: string;
  active: ActiveItem;
  onNavigate?: () => void;
}) {
  const sectionActive = active?.section.id === section.id;
  const single = section.items.length === 1;

  // Open state follows the route on navigation, but a manual toggle wins until
  // the route changes again — otherwise collapsing the section you're in fights back.
  const [open, setOpen] = React.useState(sectionActive);
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      setOpen(sectionActive);
    }
  }, [pathname, sectionActive]);

  const Icon = section.icon;

  if (single) {
    const item = section.items[0]!;
    const isActive = sectionActive;
    return (
      <Link
        href={item.href}
        onClick={onNavigate}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          isActive
            ? 'bg-sidebar-accent text-white'
            : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white',
        )}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">{section.label}</span>
      </Link>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          sectionActive
            ? 'text-white'
            : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white',
        )}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate text-left">{section.label}</span>
        <ChevronDown
          className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>

      {open ? (
        <ul className="mt-0.5 space-y-0.5 border-l border-sidebar-border pl-3 ml-[1.4rem]">
          {section.items.map((item) => {
            const isActive = active?.href === item.href;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'block rounded-md px-3 py-1.5 text-sm transition-colors',
                    isActive
                      ? 'bg-sidebar-accent font-medium text-white'
                      : 'text-sidebar-muted hover:bg-sidebar-accent/50 hover:text-white',
                  )}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export function SidebarContent({
  schoolName,
  schoolLogoUrl = null,
  features,
  role,
  navState,
  onNavigate,
  /** Leaves room for the drawer's close button so it never sits on the name. */
  reserveCloseSpace = false,
}: {
  schoolName: string;
  schoolLogoUrl?: string | null;
  /**
   * FR-A17: the tenant's resolved flag set. Filtering happens here rather
   * than in the server layout because NavSection carries a React component
   * as its icon, which cannot cross the server/client boundary.
   */
  features?: FeatureSet;
  /**
   * The signed-in user's role: sections like Fees are only for the roles that use them. Presentation
   * only; each page and the data behind it are gated by its own guard and by row-level security.
   */
  role?: string;
  navState?: NavState;
  onNavigate?: () => void;
  reserveCloseSpace?: boolean;
}) {
  const pathname = usePathname();
  const forRole = arrangeNav(navSectionsForRole(NAV_SECTIONS, role), navState);
  const sections = features ? visibleNavSections(forRole, features) : forRole;
  const [query, setQuery] = React.useState('');
  const q = query.trim().toLowerCase();
  const active = findActiveItem(pathname, sections);
  const matches = q
    ? sections.flatMap((s) =>
        s.items
          .flatMap((i) => i.tabs ?? [i])
          .filter((i) => i.label.toLowerCase().includes(q) || s.label.toLowerCase().includes(q))
          .map((i) => ({ href: i.href, label: i.label, section: s.label })),
      )
    : [];

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div
        className={cn(
          'flex items-center gap-2.5 border-b border-sidebar-border px-4 py-4',
          reserveCloseSpace && 'pr-14',
        )}
      >
        {schoolLogoUrl ? (
          <img src={schoolLogoUrl} alt="" className="h-9 w-9 shrink-0 rounded-md bg-white object-contain p-0.5" data-testid="school-logo" />
        ) : (
          <BrandMark className="h-8 w-8 rounded-md" />
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold leading-tight text-white">{schoolName}</p>
          <p className="text-xs leading-tight text-sidebar-muted">Classora</p>
        </div>
      </div>

      <div className="px-3 pt-3">
        <label className="relative block">
          <span className="sr-only">Search the menu</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sidebar-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the menu"
            className="w-full rounded-md border border-sidebar-border bg-transparent py-1.5 pl-8 pr-2 text-sm text-white placeholder:text-sidebar-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-accent"
          />
        </label>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {q ? (
          matches.length ? (
            <ul className="space-y-0.5">
              {matches.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => {
                      setQuery('');
                      onNavigate?.();
                    }}
                    className="block rounded-md px-3 py-1.5 text-sm text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white"
                  >
                    {item.label}
                    <span className="block text-xs text-sidebar-muted">{item.section}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-2 text-sm text-sidebar-muted">Nothing matches “{query.trim()}”.</p>
          )
        ) : (
          sections.map((section, i) => (
            <React.Fragment key={section.id}>
              {section.group && section.group !== sections[i - 1]?.group ? (
                <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted">{section.group}</p>
              ) : null}
              <SectionGroup section={section} pathname={pathname} active={active} onNavigate={onNavigate} />
            </React.Fragment>
          ))
        )}
      </nav>
    </div>
  );
}

/** Fixed rail on desktop; the mobile drawer renders the same content in a sheet. */
export function Sidebar({
  schoolName,
  schoolLogoUrl = null,
  features,
  role,
  navState,
  /** FR-A16: the impersonation banner owns the top 2.75rem of the viewport. */
  impersonating = false,
}: {
  schoolName: string;
  schoolLogoUrl?: string | null;
  features?: FeatureSet;
  role?: string;
  navState?: NavState;
  impersonating?: boolean;
}) {
  return (
    <aside className="hidden w-64 shrink-0 border-r border-sidebar-border lg:block print:hidden">
      <div className={cn('fixed bottom-0 left-0 w-64', impersonating ? 'top-11' : 'top-0')}>
        <SidebarContent schoolName={schoolName} schoolLogoUrl={schoolLogoUrl} features={features} role={role} navState={navState} />
      </div>
    </aside>
  );
}
