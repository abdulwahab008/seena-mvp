import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { BrandingSlots, ThemeForm, type AssetRow } from './branding-list';
import { AddressForm } from './address-form';
import { SchoolNameForm } from './school-name-form';
import { getCurrentActor } from '@/lib/hr/current-role';

export default async function BrandingPage() {
  const actor = await getCurrentActor();
  if (!actor || !['owner', 'super_admin'].includes(actor.role)) redirect('/dashboard');
  const supabase = await supabaseServer();

  const [{ data: campuses }, { data: assets }, { data: theme }, { data: addresses }, { data: tenant }] = await Promise.all([
    supabase.from('campus').select('id, code, name').eq('status', 'active').order('code'),
    supabase
      .from('branding_asset')
      .select('id, asset_type, campus_id, version, width_px, height_px, storage_path')
      .eq('is_current', true)
      .order('asset_type'),
    supabase.from('tenant_theme').select('primary_hex, secondary_hex').maybeSingle(),
    supabase.from('campus_branding').select('campus_id, address_en, address_ur'),
    supabase.from('tenant').select('name, name_ur, legal_name').maybeSingle(),
  ]);

  const rows: AssetRow[] = await Promise.all(
    (assets ?? []).map(async (a) => {
      const { data } = await supabase.storage.from('branding').createSignedUrl(a.storage_path, 900);
      return { id: a.id, assetType: a.asset_type, campusId: a.campus_id, version: a.version, widthPx: a.width_px, heightPx: a.height_px, url: data?.signedUrl ?? null };
    }),
  );
  const firstCampus = (campuses ?? [])[0];
  const logo = rows.find((r) => r.assetType === 'logo' && !r.campusId) ?? rows.find((r) => r.assetType === 'logo');
  const address = addresses?.find((a) => a.campus_id === firstCampus?.id)?.address_en;
  const schoolName = tenant?.legal_name ?? firstCampus?.name ?? 'Your school';

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="School branding" description="Your logo, name and address appear at the top of every report card, receipt, challan and certificate you print, and the logo and name at the top of the app and the parent and student portals." />

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <div>
          <h2 className="font-semibold">School name</h2>
          <p className="text-sm text-muted-foreground">Shown at the top of the app, the parent and student portals and your sign-in page, and printed on every paper.</p>
        </div>
        <SchoolNameForm name={tenant?.name ?? ''} nameUr={tenant?.name_ur ?? ''} />
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">How the top of a printed page looks</h2>
        <div className="flex items-center gap-4 rounded-md border bg-white p-4 text-black" data-testid="branding-header-preview">
          {logo?.url ? (
            <img src={logo.url} alt="School logo" className="h-16 w-16 object-contain" />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded border border-dashed text-[10px] text-gray-500">Logo</div>
          )}
          <div>
            <p className="text-lg font-bold">{schoolName}</p>
            <p className="text-sm text-gray-600">{address || 'Add your address below'}</p>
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
