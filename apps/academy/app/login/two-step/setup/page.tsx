import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth-shell';
import { requireSession } from '@/lib/auth/require-session';
import { safeRedirectTo } from '@/lib/auth/redirect';
import { supabaseServer } from '@/lib/supabase/server';
import { TWO_STEP_PATH, pendingStep, tokenClaims } from '@/lib/auth/two-step';
import { Button } from '@/components/ui/button';
import { SetupPanel } from './setup-panel';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Set up two-step sign-in' };

// Where a person lands when two-step sign-in is required of them and they have not set it up yet.
// Someone turning it on by choice does that from their Profile page.
export default async function TwoStepSetupPage({ searchParams }: { searchParams: Promise<{ redirectTo?: string }> }) {
  const user = await requireSession();
  const redirectTo = safeRedirectTo((await searchParams).redirectTo);
  const supabase = await supabaseServer();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const step = pendingStep(tokenClaims(session?.access_token), user.factors);
  if (step === 'done') redirect(redirectTo);
  if (step === 'code') redirect(TWO_STEP_PATH);

  return (
    <AuthShell
      wide
      title="Set up two-step sign-in"
      description="Two-step sign-in is required for your role. It takes about two minutes, once. After that, signing in asks for your password and a code from your phone."
      footer={
        <form action="/api/auth/sign-out" method="post">
          <Button type="submit" variant="link" size="sm" className="h-auto p-0">
            Sign out
          </Button>
        </form>
      }
    >
      <SetupPanel redirectTo={redirectTo} />
    </AuthShell>
  );
}
