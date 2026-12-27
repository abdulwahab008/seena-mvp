import { NoAccess } from '@/components/screens/status-screens';
import { canOpenModule, RESTRICTED_MODULES } from '@/lib/auth/module-access';
import { supabaseServer } from '@/lib/supabase/server';

/**
 * Wraps a restricted area of the staff app (see lib/auth/module-access.ts). A role outside the
 * area's list gets the "no access" screen instead of the page; the page itself is never rendered,
 * so none of its reads are made. The role is read off the verified token, the same claim the
 * database policies read.
 */
export async function ModuleGate({ module, children }: { module: keyof typeof RESTRICTED_MODULES & string; children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: verified } = await supabase.auth.getClaims();
  if (!canOpenModule(verified?.claims.app_role, module)) return <NoAccess area={RESTRICTED_MODULES[module]?.area} />;
  return <>{children}</>;
}
