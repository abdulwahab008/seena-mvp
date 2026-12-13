import { notFound } from 'next/navigation';
import { requireSession } from '@/lib/auth/require-session';
import { supabaseServer } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { BrandMark } from '@/components/brand';
import { MAIN_CONTENT_ID, SkipLink } from '@/components/skip-link';

export const dynamic = 'force-dynamic';

export const metadata = { title: { default: 'Classora platform', template: '%s · Classora platform' } };

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSession();
  const supabase = await supabaseServer();
  const { data: isAdmin } = await supabase.rpc('is_platform_admin');
  if (!isAdmin) notFound();

  return (
    <div className="min-h-screen bg-background">
      <SkipLink />
      <header className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
        <p className="flex items-center gap-2 font-semibold">
          <BrandMark className="h-6 w-6" />
          Classora platform
        </p>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-muted-foreground sm:inline">{user.email}</span>
          <form action="/api/auth/sign-out" method="post">
            <Button type="submit" variant="outline" size="sm" data-testid="sign-out">
              Sign out
            </Button>
          </form>
        </div>
      </header>
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-6xl p-4 focus:outline-none sm:p-6">{children}</main>
    </div>
  );
}
