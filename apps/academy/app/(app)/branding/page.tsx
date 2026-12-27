import NextImage from 'next/image';
import { supabaseServer } from '@/lib/supabase/server';
import { NoAccess } from '@/components/screens/status-screens';
import { PageHeader } from '@/components/ui/page-header';
import { BrandingSlots, ThemeForm, type AssetRow } from './branding-list';
import { AddressForm } from './address-form';
import { SchoolNameForm } from './school-name-form';
import { frameActor, frameCampuses } from '@/lib/frame';

export const metadata = { title: 'School branding' };

export default async function BrandingPage() {
  const actor = await frameActor();
  // The area is closed at its layout (lib/auth/module-access.ts); this is the same answer if the
  // page is ever rendered another way.
  if (!actor || !['owner', 'super_admin'].includes(actor.role)) return <NoAccess area="School branding" />;
  const supabase = await supabaseServer();

  const [{ data: campuses }, { data: assets }, { data: theme }, { data: addresses }, { data: tenant }] = await Promise.all([
    frameCampuses(),
    supabase
      .from('branding_asset')
      .select('id, asset_type, campus_id, version, width_px, height_px, storage_path')
      .eq('is_current', true)
      .order('asset_type'),
    supabase.from('tenant_theme').select('primary_hex, secondary_hex').maybeSingle(),
    supabase.from('campus_branding').select('campus_id, address_en, address_ur'),
    supabase.from('tenant').select('name, name_ur, legal_name').maybeSingle(),
  ]);

  // One request signs every asset on the page.
  const paths = (assets ?? []).map((a) => a.storage_path);
  const { data: signed } = paths.length ? await supabase.storage.from('branding').createSignedUrls(paths, 900) : { data: [] };
  const urlByPath = new Map<string, string>((signed ?? []).flatMap((x) => (x.path && x.signedUrl ? [[x.path, x.signedUrl] as [string, string]] : [])));
  const rows: AssetRow[] = (assets ?? []).map((a) => ({
    id: a.id,
    assetType: a.asset_type,
    campusId: a.campus_id,
    version: a.version,
    widthPx: a.width_px,
    heightPx: a.height_px,
    url: urlByPath.get(a.storage_path) ?? null,
  }));
  const firstCampus = (campuses ?? [])[0];
  const logo = rows.find((r) => r.assetType === 'logo' && !r.campusId) ?? rows.find((r) => r.assetType === 'logo');
  const address = addresses?.find((a) => a.campus_id === firstCampus?.id)?.address_en;
  const schoolName = tenant?.legal_name ?? firstCampus?.name ?? 'Your school';

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="School branding" description="Add your logo, name and address. They show on every paper you print and in the app." />

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <div>
          <h2 className="font-semibold">School name</h2>
          <p className="text-sm text-muted-foreground">Shown in the app, the parent and student portals, the sign-in page and every printed paper.</p>
        </div>
        <SchoolNameForm name={tenant?.name ?? ''} nameUr={tenant?.name_ur ?? ''} />
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">How the top of a printed page looks</h2>
        <div className="flex items-center gap-4 rounded-md border bg-card p-4 text-black" data-testid="branding-header-preview">
          {logo?.url ? (
            <NextImage unoptimized width={64} height={64} src={logo.url} alt="School logo" className="h-16 w-16 object-contain" />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded border border-dashed text-[10px] text-muted-foreground">Logo</div>
          )}
          <div>
            <p className="text-lg font-bold">{schoolName}</p>
            <p className="text-sm text-muted-foreground">{address || 'Add your address below'}</p>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">Logo, signature and stamp</h2>
        <BrandingSlots assets={rows} campuses={(campuses ?? []).map((c) => ({ id: c.id, name: c.name }))} />
      </section>

      <AddressForm
        campuses={(campuses ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          addressEn: addresses?.find((a) => a.campus_id === c.id)?.address_en ?? '',
          addressUr: addresses?.find((a) => a.campus_id === c.id)?.address_ur ?? '',
        }))}
      />

      <details className="rounded-lg border bg-card p-5">
        <summary className="cursor-pointer select-none font-semibold">Colours</summary>
        <div className="pt-4">
          <ThemeForm primaryHex={theme?.primary_hex ?? null} secondaryHex={theme?.secondary_hex ?? null} />
        </div>
      </details>
    </div>
  );
}
