'use client';

import * as React from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { Bell, ChevronRight, ClipboardCheck, LogOut, Menu, User, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { NAV_SECTIONS, breadcrumbsFor, findActiveItem, navSectionsForRole, type NavState } from '@/lib/navigation';
import { frontPageOfSection, searchableTasks } from '@/lib/short-menu';
import { visibleNavSections, type FeatureSet } from '@/lib/features';
import { SidebarContent } from './sidebar';
import { GlobalSearch } from './global-search';
import { CampusSwitcher, type CampusOption } from './campus-switcher';

function Breadcrumbs() {
  const pathname = usePathname();
  const crumbs = breadcrumbsFor(pathname);
  if (crumbs.length === 0) return null;
  // The first crumb names the part of the app; it leads back to that part's front page.
  const section = findActiveItem(pathname)?.section.id;
  if (crumbs.length > 1 && section) crumbs[0] = { ...crumbs[0]!, href: frontPageOfSection(section) };

  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 sm:block">
      <ol className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
              {i > 0 ? <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden /> : null}
              {last ? (
                <span className="truncate font-medium text-foreground" aria-current="page">
                  {c.label}
                </span>
              ) : c.href ? (
                <Link href={c.href} className="truncate hover:text-foreground hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate">{c.label}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function UserMenu({ email, role }: { email: string; role: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const initials = email.slice(0, 2).toUpperCase();

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full p-1 pe-2 text-sm transition-colors hover:bg-muted"
        data-testid="user-menu-trigger"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
          {initials}
        </span>
        <span className="hidden max-w-[10rem] truncate text-muted-foreground md:inline">{email}</span>
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute end-0 z-50 mt-2 w-64 animate-fade-in overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg"
          data-testid="user-menu"
        >
          <div className="border-b px-4 py-3">
            <p className="truncate text-sm font-medium">{email}</p>
            <p className="mt-0.5 text-xs capitalize text-muted-foreground">
              {role.replace(/_/g, ' ')}
            </p>
          </div>
          <div className="p-1">
            <Link
              href="/account"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm hover:bg-muted"
            >
              <User className="h-4 w-4 text-muted-foreground" aria-hidden />
              Your profile
            </Link>
            <form action="/api/auth/sign-out" method="post" className="contents">
              <button
                type="submit"
                role="menuitem"
                className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-start text-sm text-destructive hover:bg-destructive-muted"
                data-testid="sign-out"
              >
                <LogOut className="h-4 w-4" aria-hidden />
                Sign out
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AppHeader({
  email,
  role,
  schoolName,
  schoolLogoUrl = null,
  features,
  /** FR-A16: the impersonation banner is fixed to the top, so the header sticks below it. */
  impersonating = false,
  campuses = [],
  activeCampusId = null,
  unreadCount = 0,
  navState,
  userId,
  approvalsWaiting = null,
}: {
  email: string;
  role: string;
  schoolName: string;
  schoolLogoUrl?: string | null;
  features?: FeatureSet;
  impersonating?: boolean;
  campuses?: CampusOption[];
  activeCampusId?: string | null;
  unreadCount?: number;
  navState?: NavState;
  /** Whose menu the phone drawer shows; see SidebarContent. */
  userId?: string;
  /**
   * How many requests wait for this person's decision (audit UX-04), or null when nothing is ever
   * routed to them: then the inbox link is not shown at all.
   */
  approvalsWaiting?: number | null;
}) {
  const [drawer, setDrawer] = React.useState(false);
  const navDialog = React.useRef<HTMLDialogElement>(null);
  const navOpener = React.useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const pages = React.useMemo(() => {
    const forRole = navSectionsForRole(NAV_SECTIONS, role, navState?.actsAs);
    const sections = features ? visibleNavSections(forRole, features) : forRole;
    // Jobs first ("Take a fee payment"), then every page by its own name.
    return [
      ...searchableTasks(sections),
      ...sections.flatMap((s) =>
        s.items.flatMap((i) =>
          i.tabs ? i.tabs.map((t) => ({ href: t.href, label: t.label, section: i.label })) : [{ href: i.href, label: i.label, section: s.label }],
        ),
      ),
    ];
  }, [role, features, navState?.actsAs]);

  // A drawer that survives navigation hides the page the user just asked for.
  React.useEffect(() => setDrawer(false), [pathname]);

  React.useEffect(() => {
    const el = navDialog.current;
    if (!drawer || !el) return;
    const opener = navOpener.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    el.showModal();
    const desktop = window.matchMedia('(min-width: 1024px)');
    const resize = () => { if (desktop.matches) setDrawer(false); };
    desktop.addEventListener('change', resize);
    return () => {
      desktop.removeEventListener('change', resize);
      el.close();
      document.body.style.overflow = overflow;
      opener?.focus({ preventScroll: true });
    };
  }, [drawer]);

  return (
    <>
      <header
        className={cn(
          'sticky z-30 flex h-14 items-center gap-3 border-b bg-surface/90 px-4 backdrop-blur supports-[backdrop-filter]:bg-surface/75 sm:px-6 print:hidden',
          impersonating ? 'top-11' : 'top-0',
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={() => setDrawer(true)}
          ref={navOpener}
          aria-haspopup="dialog"
          aria-expanded={drawer}
          aria-label="Open navigation"
          data-testid="open-nav"
        >
          <Menu className="h-5 w-5" />
        </Button>

        <Breadcrumbs />

        <div className="ms-auto flex items-center gap-2">
          <CampusSwitcher campuses={campuses} activeId={activeCampusId} />
          <GlobalSearch pages={pages} />
          {approvalsWaiting !== null ? (
            <Link
              href="/approvals"
              aria-label={approvalsWaiting ? `Approvals inbox, ${approvalsWaiting} waiting` : 'Approvals inbox'}
              className="relative rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              data-testid="approvals-link"
            >
              <ClipboardCheck className="h-5 w-5" aria-hidden />
              {approvalsWaiting > 0 ? (
                <span className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground" data-testid="approvals-waiting">
                  {approvalsWaiting > 99 ? '99+' : approvalsWaiting}
                </span>
              ) : null}
            </Link>
          ) : null}
          <Link
            href="/notifications"
            aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            className="relative rounded-full p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            data-testid="notifications-bell"
          >
            <Bell className="h-5 w-5" aria-hidden />
            {unreadCount > 0 ? (
              <span className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground" data-testid="notifications-unread">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            ) : null}
          </Link>
          <UserMenu email={email} role={role} />
        </div>
      </header>

      {drawer ? (
        <dialog
          ref={navDialog}
          aria-label="Navigation"
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-foreground/40 lg:hidden"
          onCancel={event => { event.preventDefault(); setDrawer(false); }}
          onClick={event => { if (event.target === event.currentTarget) setDrawer(false); }}
        >
          <div className="absolute inset-y-0 start-0 w-72 max-w-full animate-slide-in-left shadow-lg">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute end-2 top-3 z-10 text-sidebar-foreground hover:bg-sidebar-accent hover:text-white"
              onClick={() => setDrawer(false)}
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </Button>
            <SidebarContent
              schoolName={schoolName}
              schoolLogoUrl={schoolLogoUrl}
              features={features}
              role={role}
              navState={navState}
              userId={userId}
              onNavigate={() => setDrawer(false)}
              reserveCloseSpace
            />
          </div>
        </dialog>
      ) : null}
    </>
  );
}
