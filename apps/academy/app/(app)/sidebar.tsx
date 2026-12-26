'use client';

import NextImage from 'next/image';
import * as React from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Clock, LayoutList, Pin, Search } from 'lucide-react';
import { BrandMark } from '@/components/brand';
import { cn } from '@/lib/utils';
import { NAV_SECTIONS, arrangeNav, findActiveItem, navSectionsForRole, type NavSection, type NavState } from '@/lib/navigation';

import { visibleNavSections, type FeatureSet } from '@/lib/features';
import { MAX_PINNED, isPinned, recordVisit, resolveNavPages, setSectionOpen, togglePinned, type NavMemory } from '@/lib/nav-memory';
import { useNavMemory } from '@/lib/use-nav-memory';
import { shortMenu } from '@/lib/short-menu';

type ActiveItem = ReturnType<typeof findActiveItem>;

/** The "Recent" list is remembered as open or closed under this id, beside the real sections. */
const RECENT_ID = '__recent';

/**
 * Pins the page to the top of the menu, or takes the pin off. The name stays short and the page's
 * own link describes it, so a screen reader says "Pin page, Daily Register".
 */
function PinButton({
  href,
  describedBy,
  pinned,
  full,
  onToggle,
}: {
  href: string;
  describedBy: string;
  pinned: boolean;
  /** No room for another pin. */
  full: boolean;
  onToggle: (href: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onToggle(href)}
      disabled={!pinned && full}
      aria-label={pinned ? 'Unpin page' : 'Pin page'}
      aria-pressed={pinned}
      aria-describedby={describedBy}
      data-testid={`nav-pin-${href}`}
      className={cn(
        'absolute end-1 top-1/2 -translate-y-1/2 rounded p-1 transition-opacity hover:text-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-accent disabled:cursor-not-allowed',
        pinned ? 'text-white' : 'text-sidebar-muted opacity-70 lg:opacity-0 lg:group-hover/item:opacity-100',
      )}
    >
      <Pin className={cn('h-3.5 w-3.5', pinned && 'fill-current')} aria-hidden />
    </button>
  );
}

function SectionGroup({
  section,
  pathname,
  active,
  memory,
  onRemember,
  onPin,
  onNavigate,
}: {
  section: NavSection;
  pathname: string;
  active: ActiveItem;
  memory: NavMemory;
  /** Remembers that the person opened or closed this section themselves. */
  onRemember: (sectionId: string, open: boolean) => void;
  onPin: (href: string) => void;
  onNavigate?: () => void;
}) {
  const sectionActive = active?.section.id === section.id;
  const single = section.items.length === 1;
  const id = React.useId();

  // Two reasons a section is open. The section of the page you are on opens by itself when you
  // arrive, and closing it by hand wins until the route changes again (otherwise it fights back).
  // A section you opened yourself is remembered and stays open as you move around (audit UX-02:
  // it used to snap shut on every navigation), until you close it.
  const [auto, setAuto] = React.useState(sectionActive);
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      setAuto(sectionActive);
    }
  }, [pathname, sectionActive]);
  const open = auto || memory.open.includes(section.id);
  const full = memory.pinned.length >= MAX_PINNED;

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
        onClick={() => {
          setAuto(false);
          onRemember(section.id, !open);
        }}
        aria-expanded={open}
        className={cn(
          'flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          sectionActive
            ? 'text-white'
            : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white',
        )}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate text-start">{section.label}</span>
        <ChevronDown
          className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>

      {open ? (
        <ul className="mt-0.5 space-y-0.5 border-s border-sidebar-border ps-3 ms-[1.4rem]">
          {section.items.map((item, n) => {
            const isActive = active?.href === item.href;
            const linkId = `${id}-${n}`;
            return (
              <li key={item.href} className="group/item relative">
                <Link
                  id={linkId}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'block rounded-md py-1.5 ps-3 pe-8 text-sm transition-colors',
                    isActive
                      ? 'bg-sidebar-accent font-medium text-white'
                      : 'text-sidebar-muted hover:bg-sidebar-accent/50 hover:text-white',
                  )}
                >
                  {item.label}
                </Link>
                <PinButton href={item.href} describedBy={linkId} pinned={isPinned(memory, item.href)} full={full} onToggle={onPin} />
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
  userId,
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
  /**
   * Whose menu this is. With it the menu remembers, on this device, the sections this person left
   * open, the pages they pinned and the pages they opened last. Without it nothing is remembered.
   */
  userId?: string;
  onNavigate?: () => void;
  reserveCloseSpace?: boolean;
}) {
  const pathname = usePathname();
  const forRole = arrangeNav(navSectionsForRole(NAV_SECTIONS, role, navState?.actsAs), navState);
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

  const [memory, updateMemory] = useNavMemory(userId);
  const pinId = React.useId();
  const activeHref = active?.href;
  // The dashboard is always the first thing in the menu; listing it under Recent helps nobody.
  React.useEffect(() => {
    if (activeHref && activeHref !== '/dashboard') updateMemory((m) => recordVisit(m, activeHref));
  }, [activeHref, updateMemory]);
  const onPin = React.useCallback((href: string) => updateMemory((m) => togglePinned(m, href)), [updateMemory]);
  const onRemember = React.useCallback((sectionId: string, open: boolean) => updateMemory((m) => setSectionOpen(m, sectionId, open)), [updateMemory]);
  // Only pages still in this person's menu: a pin outlives neither a role change nor a module switched off.
  const pinned = resolveNavPages(memory.pinned, sections);
  const recent = resolveNavPages(memory.recent, sections).filter((p) => p.href !== activeHref && !isPinned(memory, p.href));
  const recentOpen = memory.open.includes(RECENT_ID);

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div
        className={cn(
          'flex items-center gap-2.5 border-b border-sidebar-border px-4 py-4',
          reserveCloseSpace && 'pe-14',
        )}
      >
        {schoolLogoUrl ? (
          <NextImage unoptimized width={36} height={36} src={schoolLogoUrl} alt="" className="h-9 w-9 shrink-0 rounded-md bg-card object-contain p-0.5" data-testid="school-logo" />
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
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sidebar-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the menu"
            className="w-full rounded-md border border-sidebar-border bg-transparent py-1.5 ps-8 pe-2 text-sm text-white placeholder:text-sidebar-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-accent"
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
          <>
            {pinned.length ? (
              <div className="pb-2" data-testid="nav-pinned">
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted">Pinned</p>
                <ul className="space-y-0.5">
                  {pinned.map((page, n) => {
                    const isActive = activeHref === page.href;
                    const linkId = `${pinId}-${n}`;
                    return (
                      <li key={page.href} className="group/item relative">
                        <Link
                          id={linkId}
                          href={page.href}
                          onClick={onNavigate}
                          aria-current={isActive ? 'page' : undefined}
                          className={cn(
                            'block truncate rounded-md py-1.5 ps-3 pe-8 text-sm transition-colors',
                            isActive ? 'bg-sidebar-accent font-medium text-white' : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white',
                          )}
                        >
                          {page.label}
                        </Link>
                        <PinButton href={page.href} describedBy={linkId} pinned full={false} onToggle={onPin} />
                      </li>
                    );
                  })}
                </ul>
                {pinned.length >= MAX_PINNED ? (
                  <p className="px-3 pt-1 text-xs text-sidebar-muted" data-testid="nav-pinned-full">
                    {MAX_PINNED} pages pinned. Unpin one to pin another.
                  </p>
                ) : null}
              </div>
            ) : null}
            {!memory.full ? (
              <ul className="space-y-0.5" data-testid="nav-short">
                {shortMenu(sections).map(({ id, label, icon: Icon, href, sectionIds }) => {
                  const isActive = pathname === href || pathname === `/menu/${id}` || (!!active && sectionIds.includes(active.section.id));
                  return (
                    <li key={id}>
                      <Link
                        href={href}
                        onClick={onNavigate}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                          isActive ? 'bg-sidebar-accent text-white' : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white',
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="truncate">{label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {memory.full && recent.length ? (
              <div data-testid="nav-recent">
                <button
                  type="button"
                  onClick={() => onRemember(RECENT_ID, !recentOpen)}
                  aria-expanded={recentOpen}
                  className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-white"
                >
                  <Clock className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="flex-1 truncate text-start">Recent</span>
                  <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', recentOpen && 'rotate-180')} aria-hidden />
                </button>
                {recentOpen ? (
                  <ul className="ms-[1.4rem] mt-0.5 space-y-0.5 border-s border-sidebar-border ps-3">
                    {recent.map((page) => (
                      <li key={page.href}>
                        <Link
                          href={page.href}
                          onClick={onNavigate}
                          className="block truncate rounded-md px-3 py-1.5 text-sm text-sidebar-muted transition-colors hover:bg-sidebar-accent/50 hover:text-white"
                        >
                          {page.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            {memory.full && sections.map((section, i) => (
              <React.Fragment key={section.id}>
                {section.group && section.group !== sections[i - 1]?.group ? (
                  <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted">{section.group}</p>
                ) : null}
                <SectionGroup section={section} pathname={pathname} active={active} memory={memory} onRemember={onRemember} onPin={onPin} onNavigate={onNavigate} />
              </React.Fragment>
            ))}
          </>
        )}
      </nav>

      <button
        type="button"
        onClick={() => updateMemory((m) => ({ ...m, full: !m.full }))}
        aria-pressed={memory.full}
        data-testid="nav-mode"
        className="flex items-center gap-3 border-t border-sidebar-border px-6 py-3 text-start text-sm text-sidebar-muted transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-accent"
      >
        <LayoutList className="h-4 w-4 shrink-0" aria-hidden />
        {memory.full ? 'Short menu' : 'Full menu: all features'}
      </button>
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
  userId,
  /** FR-A16: the impersonation banner owns the top 2.75rem of the viewport. */
  impersonating = false,
}: {
  schoolName: string;
  schoolLogoUrl?: string | null;
  features?: FeatureSet;
  role?: string;
  navState?: NavState;
  userId?: string;
  impersonating?: boolean;
}) {
  return (
    <aside className="hidden w-64 shrink-0 border-e border-sidebar-border lg:block print:hidden">
      <div className={cn('fixed bottom-0 start-0 w-64', impersonating ? 'top-11' : 'top-0')}>
        <SidebarContent schoolName={schoolName} schoolLogoUrl={schoolLogoUrl} features={features} role={role} navState={navState} userId={userId} />
      </div>
    </aside>
  );
}
