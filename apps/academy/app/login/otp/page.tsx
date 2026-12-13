import Link from 'next/link';
import { AuthShell } from '@/components/auth-shell';
import { ForgetPortalCopy } from '@/components/portal/offline-copy';
import { OtpForm } from './otp-form';
import { captchaSettings } from '@/lib/auth/captcha';

export const metadata = { title: 'Sign in with your mobile number' };

export default function OtpLoginPage() {
  return (
    <AuthShell
      title="Sign in with your mobile number"
      footer={
        <Link href="/login" className="font-medium text-foreground underline">
          Sign in with a password instead
        </Link>
      }
    >
      <ForgetPortalCopy />
      <OtpForm captchaSettings={captchaSettings()} />
    </AuthShell>
  );
}
