import NextImage from 'next/image';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/auth/require-session';
import { isNoSchoolRedirect, portalRedirectFor } from '@/lib/auth/portal-access';
import { supabaseServer } from '@/lib/supabase/server';
import { schoolBrand } from '@/lib/school-brand';
import { getLang } from '@/lib/i18n/server';
import { dirFor, t } from '@/lib/i18n/messages';
import { PORTAL_HOME, PORTAL_PAGES, portalPagesFor } from '@/lib/portal/pages';
import { schoolFeatureState } from '@/lib/features-server';
import { LanguageToggle } from '@/components/language-toggle';
import { Button } from '@/components/ui/button';
import { LogOut } from 'lucide-react';
import { PortalNav } from './portal-nav';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/skip-link';
import { OfflineCopy, OfflineNotice } from '@/components/portal/offline-copy';

// The parent/guardian portal. Deliberately separate from (app)'s layout —
// that one's nav links (Campuses, Fees, Staff...) are all staff surfaces a
// parent's own RLS would mostly return empty on; this is the one guardians
// (FR-C11) actually land in.
// Tab titles follow the parent's language, like the pages themselves (lib/portal/page-title.ts).
export async function generateMetadata(): Promise<Metadata> {
  const name = t(await getLang(), 'portal.title');
  return { title: { default: name, template: `%s · ${name}` } };
}

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  // Guardians reach the portal through their own activation flow, which
  // creates no app_user row, so the /no-school membership rule of the staff app
  // does not apply here.
  const user = await requireSession();

  // Only a guardian may render any portal page. The pages below pick "this
  // guardian's children" with an unfiltered enrolment query and trust row-level
  // security to have narrowed it; for staff that policy is campus-wide, so a staff
  // or student session that typed a portal URL used to see every child in the
  // campus (and a real fee balance) here. See lib/auth/portal-access.ts.
  const supabase = await supabaseServer();
  const { data: verified } = await supabase.auth.getClaims();
  const target = portalRedirectFor(verified?.claims.app_role);
  if (target) {
    if (isNoSchoolRedirect(target)) {
      // A guardian whose token predates being linked to a child carries the role
      // 'none' until it refreshes; they still own a guardian row and belong here.
      const { data: guardian } = await supabase
        .from('guardian')
        .select('id')
        .eq('auth_user_id', user.id)
        .maybeSingle();
      if (!guardian) redirect(target);
    } else {
      redirect(target);
    }
  }

  const lang = await getLang();
  const brand = await schoolBrand();
  // A module the school has switched off is left out of the menu (its pages are closed anyway).
  const switches = await schoolFeatureState();
  const pages = switches.known ? portalPagesFor(switches.features) : PORTAL_PAGES;

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6" dir={dirFor(lang)} lang={lang}>
      <SkipLink label={t(lang, 'portal.skip')} />
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2" data-testid="portal-school">
          {brand?.logoUrl && <NextImage unoptimized width={40} height={40} src={brand.logoUrl} alt="" className="h-10 w-10 shrink-0 object-contain" data-testid="school-logo" />}
          <div className="min-w-0">
            {brand && <p className="text-sm font-medium leading-snug">{lang === 'ur' && brand.nameUr ? brand.nameUr : brand.name}</p>}
            <h1 className="text-lg font-semibold leading-tight">{t(lang, 'portal.title')}</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle lang={lang} />
          <form action="/api/auth/sign-out" method="POST">
            <Button variant="ghost" size="sm" type="submit" className="gap-2 text-muted-foreground hover:text-foreground">
              <LogOut className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">{t(lang, 'portal.signOut')}</span>
            </Button>
          </form>
        </div>
      </div>
      <PortalNav
        links={[{ href: PORTAL_HOME, label: t(lang, 'nav.home'), primary: true }, ...pages.map((l) => ({ href: l.href, label: t(lang, l.label), primary: l.primary }))]}
        moreLabel={t(lang, 'nav.more')}
        menuLabel={t(lang, 'nav.menu')}
      />
      <OfflineNotice lang={lang} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none">
        {children}
      </main>
      {/* Off unless the parent turns it on, on their own phone (audit FE-03, UX-11). */}
      <footer className="mt-10 border-t pt-4">
        <OfflineCopy userId={user.id} lang={lang} />
      </footer>
    </div>
  );
}
