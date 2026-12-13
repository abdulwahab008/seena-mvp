import Link from 'next/link';
import { AuthShell } from '@/components/auth-shell';
import { Card, CardContent, CardHeader, CardDescription } from '@/components/ui/card';
import { supabaseServer } from '@/lib/supabase/server';
import { ActivateForm } from './activate-form';
import { captchaSettings } from '@/lib/auth/captcha';

export const metadata = { title: 'Activate your parent account' };

export default async function GuardianActivatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('get_guardian_invite_preview', { p_token: token }).maybeSingle();

  if (!data || !data.valid || !data.has_phone) {
    return (
      <AuthShell
        title="Invitation not valid"
        description="This activation link has expired, was already used, or does not exist. Ask the school to send a new one."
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

  if (data.locked) {
    return (
      <AuthShell
        title="Too many attempts"
        description="This invite is temporarily locked after too many wrong codes. Try again in 30 minutes."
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
      <Card className="w-full max-w-sm" data-testid="guardian-activate-preview">
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none tracking-tight">Join {data.tenant_name}</h1>
          <CardDescription>
            Activate your parent portal account, {data.guardian_name}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActivateForm token={token} phoneHint={data.phone_masked ?? 'the phone number the school has for you'} isClaim={Boolean(data.is_claim)} captchaSettings={captchaSettings()} />
        </CardContent>
      </Card>
    </main>
  );
}
