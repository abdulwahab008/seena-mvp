import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { failed } from '@/lib/observability/api';
import { getCurrentActor } from '@/lib/hr/current-role';
import { mayOpenBrandingAsset } from '@/lib/branding/open-kinds';

// FR-A18 AC5: a parent with no session can still render a branding image
// (the future report-card PDF viewer's use case) via a signed link — the
// branding bucket is private, so this route, not a public bucket, is the
// only path to it. assetId is an unguessable uuid; the service-role
// client is required only to bypass storage.objects RLS for a caller
// that carries no JWT at all.
//
// That holds for the pictures a school shows the world: its logo and its letterhead. A
// principal's signature and the school's stamp are what make a certificate look genuine, so
// those two are given only to a signed-in member of staff of the same school
// (lib/branding/open-kinds.ts). Everyone else gets the same "not found" as for an id that does
// not exist.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: 'Asset not found.' }, { status: 404 });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  if (!UUID.test(assetId)) return notFound();
  const admin = supabaseServiceRole();

  const { data: asset, error: fetchError } = await admin.from('branding_asset').select('storage_path, asset_type, tenant_id').eq('id', assetId).maybeSingle();
  if (fetchError || !asset) return notFound();

  if (!mayOpenBrandingAsset(asset, null)) {
    const actor = await getCurrentActor();
    if (!mayOpenBrandingAsset(asset, actor)) return notFound();
  }

  const { data, error } = await admin.storage.from('branding').createSignedUrl(asset.storage_path, 900);
  if (error || !data) return failed('api/branding-asset/[assetId]', error, { error: 'Could not generate a signed URL.' }, 500);

  return NextResponse.json({ url: data.signedUrl }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
