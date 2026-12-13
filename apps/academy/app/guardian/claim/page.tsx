import Link from 'next/link';
import { AuthShell } from '@/components/auth-shell';
import { ClaimForm } from './claim-form';

export const metadata = { title: 'Activate your parent account' };

export default function GuardianClaimPage() {
  return (
    <AuthShell
      title="Activate your parent account"
      description="Use your child's GR number and the last 6 digits of your CNIC. We'll send a code to the phone number the school has on file."
      footer={
        <Link href="/login" className="font-medium text-foreground underline">
          Back to sign in
        </Link>
      }
    >
      <ClaimForm />
    </AuthShell>
  );
}
