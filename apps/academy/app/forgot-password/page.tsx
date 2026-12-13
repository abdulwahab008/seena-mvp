import Link from 'next/link';
import { AuthShell } from '@/components/auth-shell';
import { ForgotPasswordForm } from './forgot-password-form';

export const metadata = { title: 'Reset your password' };

export const dynamic = 'force-dynamic';

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Reset your password"
      description="Enter the email address you sign in with and we'll send you a reset link."
      footer={
        <>
          <p>
            Parent?{' '}
            <Link href="/login/otp" className="font-medium text-foreground underline">
              Sign in with a code to your phone
            </Link>
          </p>
          <p>Students: ask the school office to reset your password.</p>
          <p>
            <Link href="/login" className="font-medium text-foreground underline">
              Back to sign in
            </Link>
          </p>
        </>
      }
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
