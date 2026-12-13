import type { LucideIcon } from 'lucide-react';
import {
  BookOpenCheck,
  Bus,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Download,
  FileBadge,
  GraduationCap,
  Handshake,
  LayoutGrid,
  LifeBuoy,
  ListChecks,
  Megaphone,
  MessageSquareText,
  NotebookPen,
  Plane,
  UserPlus,
  Utensils,
  Wallet,
} from 'lucide-react';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { PORTAL_GROUPS, PORTAL_PAGES, portalPagesFor } from '@/lib/portal/pages';
import { schoolFeatureState } from '@/lib/features-server';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import { cn } from '@/lib/utils';
import { NoChild } from '../no-child';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.home');

export const dynamic = 'force-dynamic';

// One picture per page, so a parent who reads little can still find the way.
const ICONS: Record<string, LucideIcon> = {
  '/portal/attendance': CalendarCheck,
  '/portal/homework': NotebookPen,
  '/portal/fees': Wallet,
  '/portal/timetable': CalendarClock,
  '/portal/results': GraduationCap,
  '/portal/datesheet': ClipboardList,
  '/portal/syllabus': BookOpenCheck,
  '/portal/circulars': Megaphone,
  '/portal/calendar': CalendarDays,
  '/portal/remarks': MessageSquareText,
  '/portal/ptm': Handshake,
  '/portal/consent': ListChecks,
  '/portal/downloads': Download,
  '/portal/leave': Plane,
  '/portal/transport': Bus,
  '/portal/hostel': Utensils,
  '/portal/certificates': FileBadge,
  '/portal/tickets': LifeBuoy,
  '/portal/link-child': UserPlus,
};

const one = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function PortalHomePage({ searchParams }: { searchParams: Promise<{ child?: string }> }) {
  const [{ child: asked }, lang, supabase, remembered, switches] = await Promise.all([searchParams, getLang(), supabaseServer(), rememberedChildId(), schoolFeatureState()]);
  // A module the school has switched off gets no tile (the layout leaves it out of the menu too).
  const pages = switches.known ? portalPagesFor(switches.features) : PORTAL_PAGES;

  // The parent's own children in school now (their access rules return nobody else's).
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('student:student_id(id, name_en, name_ur), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);
  const children = (enrolments ?? [])
    .flatMap((e) => {
      const student = one(e.student);
      const section = one(e.class_section);
      if (!student || !section) return [];
      const level = one(section.class_level);
      return [{ studentId: student.id, name: lang === 'ur' && student.name_ur ? student.name_ur : student.name_en, classLabel: `${level?.name_en ?? ''} ${section.name}`.trim() }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const child = pickChildFromAddress(children, { child: asked }, { studentId: (c) => c.studentId }, remembered);

  return (
    <div className="space-y-6" data-testid="portal-home">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'home.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'home.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild testId="portal-home-empty" />
      ) : (
        <section aria-label={t(lang, 'home.children')} className="space-y-2">
          <RememberChild studentId={child?.studentId} />
          <h3 className="text-sm font-medium text-muted-foreground">{t(lang, 'home.children')}</h3>
          <div className="grid gap-2 sm:grid-cols-2" data-testid="home-children">
            {children.map((c) => {
              const chosen = c.studentId === child?.studentId;
              return (
                <Link
                  key={c.studentId}
                  href={childHref('/portal/home', c.studentId)}
                  aria-current={chosen ? 'true' : undefined}
                  data-testid="home-child"
                  className={cn('flex min-h-14 items-center gap-3 rounded-lg border p-3', chosen ? 'border-primary bg-primary-muted' : 'hover:bg-muted')}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">{c.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">{c.classLabel}</span>
                  </span>
                </Link>
              );
            })}
          </div>
          {children.length > 1 && child && (
            <p className="text-xs text-muted-foreground" data-testid="home-showing">
              {t(lang, 'home.showing', { name: child.name })}
            </p>
          )}
        </section>
      )}

      <div id="all" className="scroll-mt-4 space-y-5">
        {PORTAL_GROUPS.filter((group) => pages.some((page) => page.group === group.id)).map((group) => (
          <section key={group.id} aria-label={t(lang, group.title)} className="space-y-2">
            <h3 className="text-sm font-medium text-muted-foreground">{t(lang, group.title)}</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {pages.filter((page) => page.group === group.id).map((page) => {
                const Icon = ICONS[page.href] ?? LayoutGrid;
                return (
                  <Link key={page.href} href={page.href} data-testid="home-tile" className="flex min-h-20 flex-col gap-1 rounded-lg border p-3 hover:bg-muted active:bg-muted">
                    <Icon aria-hidden className="h-5 w-5 text-primary" />
                    <span className="font-medium leading-tight">{t(lang, page.label)}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{t(lang, page.hint)}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
