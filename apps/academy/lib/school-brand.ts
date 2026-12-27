import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';

/** The school's name and logo, for the top of the app, the portals and the school's sign-in page. */
export type SchoolBrand = { name: string; nameUr: string | null; logoUrl: string | null };

const LOGO_LINK_SECONDS = 60 * 60;
// A link is handed out again for 45 minutes, so it always has at least 15 minutes left to load.
const LOGO_LINK_REUSE_MS = 45 * 60 * 1000;
const LOGO_LINKS_KEPT = 500;
const logoLinks = new Map<string, { url: string; signedAt: number }>();

// The branding bucket is private; anyone in the school can read which logo is current, and the service
// role only signs the link to it. Signing is a call to the storage service, and every page shows the
// logo, so a link is kept and reused while it is valid. The key is the file's own path: the same path
// is the same file, whoever asks.
export async function signedLogo(storagePath: string | null | undefined): Promise<string | null> {
  if (!storagePath) return null;
  const kept = logoLinks.get(storagePath);
  if (kept && Date.now() - kept.signedAt < LOGO_LINK_REUSE_MS) return kept.url;
  const { data } = await supabaseServiceRole().storage.from('branding').createSignedUrl(storagePath, LOGO_LINK_SECONDS);
  if (!data?.signedUrl) return null;
  if (logoLinks.size >= LOGO_LINKS_KEPT) logoLinks.delete(logoLinks.keys().next().value as string);
  logoLinks.set(storagePath, { url: data.signedUrl, signedAt: Date.now() });
  return data.signedUrl;
}

/** The signed-in person's school. Null when they belong to none. */
export async function schoolBrand(): Promise<SchoolBrand | null> {
  const supabase = await supabaseServer();
  const [{ data: tenant }, { data: logo }] = await Promise.all([
    supabase.from('tenant').select('name, name_ur').limit(1).maybeSingle(),
    supabase.from('branding_asset').select('storage_path').eq('asset_type', 'logo').eq('is_current', true).is('campus_id', null).limit(1).maybeSingle(),
  ]);
  if (!tenant) return null;
  return { name: tenant.name, nameUr: tenant.name_ur, logoUrl: await signedLogo(logo?.storage_path) };
}

/** A school found by its sign-in code, for someone not signed in yet. */
export async function schoolBrandBySlug(slug: string): Promise<SchoolBrand | null> {
  const admin = supabaseServiceRole();
  const { data: tenant } = await admin.from('tenant').select('id, name, name_ur').eq('slug', slug).eq('status', 'active').maybeSingle();
  if (!tenant) return null;
  const { data: logo } = await admin
    .from('branding_asset')
    .select('storage_path')
    .eq('tenant_id', tenant.id)
    .eq('asset_type', 'logo')
    .eq('is_current', true)
    .is('campus_id', null)
    .limit(1)
    .maybeSingle();
  return { name: tenant.name, nameUr: tenant.name_ur, logoUrl: await signedLogo(logo?.storage_path) };
}
