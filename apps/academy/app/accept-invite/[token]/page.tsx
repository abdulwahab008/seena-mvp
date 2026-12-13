import Link from 'next/link';
import { AuthShell } from '@/components/auth-shell';
import { Card, CardContent, CardHeader, CardDescription } from '@/components/ui/card';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { AcceptForm } from './accept-form';
import { captchaSettings } from '@/lib/auth/captcha';
import { roleLabel } from '@/lib/staff-roles';

export const metadata = { title: 'Accept your invitation' };

export default async function AcceptInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('get_invitation_preview', { p_token: token }).maybeSingle();

  const { data: state } = data?.valid ? await supabaseServiceRole().rpc('invite_account_state', { p_token: token }).maybeSingle<{ school_code: string }>() : { data: null };
  // The name already on the staff record the invitation was sent for, so they need not type it.
  const { data: staffName } = data?.valid ? await supabaseServiceRole().rpc('invitation_staff_name', { p_token: token }) : { data: null };

  if (!data || !data.valid) {
    return (
      <AuthShell
        title="Invitation not valid"
        description="This invitation link has expired, was already used, or does not exist. Ask your school to send a new one."
        footer={
          <Link href="/login" className="font-medium text-foreground underline">
            Back to sign in
          </Link>
        }
      >
        {null}
      </AuthShell>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm" data-testid="invite-preview">
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none tracking-tight">Join {data.tenant_name}</h1>
          <CardDescription>
            You&apos;ve been invited as <span className="font-medium text-foreground">{roleLabel(data.app_role)}</span>. Set a
            password to finish creating your account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AcceptForm token={token} email={data.email} schoolCode={state?.school_code ?? null} fullName={staffName ?? ''} captchaSettings={captchaSettings()} />
        </CardContent>
      </Card>
    </main>
  );
}
