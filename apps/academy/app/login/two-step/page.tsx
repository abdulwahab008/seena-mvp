import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth-shell';
import { BRAND_NAME } from '@/components/brand';
import { requireSession } from '@/lib/auth/require-session';
import { safeRedirectTo } from '@/lib/auth/redirect';
import { supabaseServer } from '@/lib/supabase/server';
import { TWO_STEP_SETUP_PATH, pendingStep, tokenClaims } from '@/lib/auth/two-step';
import { Button } from '@/components/ui/button';
import { TwoStepCodeForm } from './code-form';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Two-step sign-in' };

export default async function TwoStepPage({ searchParams }: { searchParams: Promise<{ redirectTo?: string }> }) {
  const user = await requireSession();
  const redirectTo = safeRedirectTo((await searchParams).redirectTo);
  const supabase = await supabaseServer();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const step = pendingStep(tokenClaims(session?.access_token), user.factors);
  if (step === 'done') redirect(redirectTo);
  if (step === 'setup') redirect(TWO_STEP_SETUP_PATH);

  return (
    <AuthShell
      title="Enter your code"
      description={`Open the authenticator app on your phone and type the 6-digit code it shows for ${BRAND_NAME}.`}
      footer={
        <>
          <p>Lost your phone? Ask your principal or owner to reset two-step sign-in for your account.</p>
          <form action="/api/auth/sign-out" method="post">
            <Button type="submit" variant="link" size="sm" className="h-auto p-0" data-testid="two-step-sign-out">
              Sign out
            </Button>
          </form>
        </>
      }
    >
      <TwoStepCodeForm redirectTo={redirectTo} />
    </AuthShell>
  );
}
