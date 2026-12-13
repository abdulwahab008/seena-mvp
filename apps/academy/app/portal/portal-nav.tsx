'use client';

import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export type PortalLink = { href: string; label: string; primary?: boolean };

/**
 * The portal's menu.
 *
 * On a phone it is a short row that fits the screen: Home, the four pages parents open most, the
 * page being looked at if it is another one, and "More", which opens the home screen where every
 * page has a large tile. It used to be one sideways-scrolling row of nineteen small pills, most of
 * them off the edge of the screen. On a wider screen there is room, so every page is listed.
 */
export function PortalNav({ links, moreLabel, menuLabel }: { links: PortalLink[]; moreLabel: string; menuLabel: string }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const pill = 'inline-flex min-h-10 items-center rounded-full px-3 py-2';
  return (
    <nav aria-label={menuLabel} className="mb-6 flex flex-wrap gap-1 border-b pb-2 text-sm" data-testid="portal-nav">
      {links.map((l) => {
        const active = isActive(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              pill,
              active ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              // A phone shows the main pages and wherever the parent is now; the rest are one tap away under More.
              !l.primary && !active && 'hidden sm:inline-flex',
            )}
          >
            {l.label}
          </Link>
        );
      })}
      <Link href="/portal/home#all" className={cn(pill, 'border font-medium text-foreground hover:bg-muted sm:hidden')} data-testid="portal-nav-more">
        {moreLabel}
      </Link>
    </nav>
  );
}
