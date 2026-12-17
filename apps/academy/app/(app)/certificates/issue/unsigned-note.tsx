import Link from '@/components/app-link';
import { pickActiveCampus } from '@/lib/campus-context';
import { frameCampuses, frameRole } from '@/lib/frame';
import { supabaseServer } from '@/lib/supabase/server';

/** Said before a certificate is issued: one issued without a signature stays without it. */
export async function UnsignedNote() {
  const [{ data: campuses }, { data: appUser }, supabase] = await Promise.all([frameCampuses(), frameRole(), supabaseServer()]);
  const campus = await pickActiveCampus(campuses);
  if (!campus) return null;
  const { data: identity, error } = await supabase.rpc('resolve_signing_identity', { p_campus_id: campus.id });
  if (identity || error) return null;
  const canAdd = appUser?.app_role === 'super_admin' || appUser?.app_role === 'owner';
  return (
    <p className="rounded-md border p-3 text-sm" data-testid="certificate-unsigned-note">
      {campus.name} has no signature saved, so certificates will print with a blank line to sign by hand.{' '}
      {canAdd ? (
        <Link href="/certificates/signing" className="text-primary underline">
          Add the signature and stamp
        </Link>
      ) : (
        'Ask the owner to add one under Certificate Settings.'
      )}
    </p>
  );
}
