import { supabaseServer } from '@/lib/supabase/server';
import { frameActor } from '@/lib/frame';

export const LIBRARY_STAFF_ROLES = ['super_admin', 'owner', 'principal', 'librarian'] as const;

/**
 * Who is looking at the library pages. Presentation only: the RPCs re-check the role.
 * Only pages inside the staff frame call this, so the role and the school come from the frame
 * (lib/frame.ts) and cost no extra read.
 */
export async function libraryViewer() {
  const supabase = await supabaseServer();
  const [
    {
      data: { user },
    },
    actor,
  ] = await Promise.all([supabase.auth.getUser(), frameActor()]);
  const role = actor?.role ?? null;
  return { supabase, userId: user!.id, tenantId: actor?.tenantId ?? null, role, isStaff: role !== null && (LIBRARY_STAFF_ROLES as readonly string[]).includes(role) };
}
