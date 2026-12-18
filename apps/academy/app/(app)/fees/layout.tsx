import { headers } from 'next/headers';
import { FeatureGate } from '@/components/feature-gate';
import { NoAccess } from '@/components/screens/status-screens';
import { canOpenFeesPath } from '@/lib/auth/fee-access';
import { PATHNAME_HEADER } from '@/lib/auth/redirect';
import { supabaseServer } from '@/lib/supabase/server';

// Fee data is for the people who handle fees. The database enforces it (the core fee tables ask for
// a finance role), so a session without one would only see empty tables here. It is shown the
// "no access" screen instead, the same one every other closed area shows (audit ARCH-04): being
// sent to the dashboard without a word looked like a broken link. The page itself is never
// rendered, so none of its reads are made. The role is read off the verified token, the same claim
// the database policies read. See lib/auth/fee-access.ts.
export default async function FeesLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: verified } = await supabase.auth.getClaims();
  const pathname = ((await headers()).get(PATHNAME_HEADER) ?? '').split('?')[0] ?? '';
  if (!canOpenFeesPath(verified?.claims.app_role, pathname)) return <NoAccess area={FEES_AREA} />;
  return <FeatureGate area="/fees">{children}</FeatureGate>;
}

// An admissions officer or a receptionist has one or two fees pages of their own, so the screen
// names the part that is closed and not the whole of Fees.
const FEES_AREA = 'This part of Fees';
