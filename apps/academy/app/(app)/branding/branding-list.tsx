'use client';

import NextImage from 'next/image';
import { useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { uploadBrandingAsset, setTenantTheme } from './actions';
import { BRANDING_ASSET_TYPES, BRANDING_MIN_WIDTH_PX } from '@/lib/validation/school';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';

type AssetType = (typeof BRANDING_ASSET_TYPES)[number];
export type AssetRow = { id: string; assetType: string; campusId: string | null; version: number; widthPx: number; heightPx: number; url: string | null };
export type CampusOption = { id: string; name: string };

const SLOT: Record<AssetType, { title: string; hint: string }> = {
  logo: { title: 'Logo', hint: 'Top of every report card, receipt and certificate.' },
  letterhead: { title: 'Letterhead', hint: 'A full-width header image, if you have one.' },
  signature: { title: "Principal's signature", hint: 'Printed above the signature line.' },
  stamp: { title: 'School stamp', hint: 'Printed beside the signature.' },
};

function measureImage(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read image dimensions.'));
    };
    img.src = url;
  });
}

function Slot({ type, asset, campusId }: { type: AssetType; asset: AssetRow | undefined; campusId: string | null }) {
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const upload = (file: File) =>
    startTransition(async () => {
      let size: { width: number; height: number };
      try {
        size = await measureImage(file);
      } catch {
        return void toast.error('Could not open this picture. Choose another file.');
      }
      const fd = new FormData();
      fd.set('file', file);
      fd.set('assetType', type);
      fd.set('widthPx', String(size.width));
      fd.set('heightPx', String(size.height));
      if (campusId) fd.set('campusId', campusId);
      const r = await uploadBrandingAsset({ error: null }, fd);
      if (inputRef.current) inputRef.current.value = '';
      if (r.error) return void toast.error(r.error);
      toast.success('Picture uploaded.');
    });

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4" data-testid={asset ? `branding-asset-row-${asset.id}` : `branding-slot-${type}`}>
      <div>
        <p className="font-medium">{SLOT[type].title}</p>
        <p className="text-xs text-muted-foreground">{SLOT[type].hint}</p>
      </div>
      <div className="flex h-24 items-center justify-center rounded-md bg-muted/40">
        {asset?.url ? (
          // Load the short-lived signed URL directly so the optimizer cannot cache a private image.
          <NextImage unoptimized width={80} height={80} src={asset.url} alt={SLOT[type].title} className="h-auto max-h-20 w-auto max-w-full object-contain" />
        ) : (
          <span className="text-xs text-muted-foreground">Not uploaded</span>
        )}
      </div>
      {asset && (
        <p className="text-xs text-muted-foreground">
          {asset.widthPx}×{asset.heightPx}px · version {asset.version}
        </p>
      )}
      <input aria-label="Image file"
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png"
        className="hidden"
        data-testid={`branding-file-input-${type}`}
        onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
      />
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => inputRef.current?.click()} data-testid={`branding-upload-${type}`}>
        {pending ? 'Uploading…' : asset ? 'Replace' : 'Upload'}
      </Button>
      <p className="text-[11px] text-muted-foreground">PNG or JPG, at least {BRANDING_MIN_WIDTH_PX[type]}px wide.</p>
    </div>
  );
}

export function BrandingSlots({ assets, campuses }: { assets: AssetRow[]; campuses: CampusOption[] }) {
  const [scope, setScope] = useState<string>('school');
  const campusId = scope === 'school' ? null : scope;
  // A campus uses its own item where it has one, otherwise the whole school's.
  const current = (type: AssetType) =>
    (campusId && assets.find((a) => a.assetType === type && a.campusId === campusId)) || assets.find((a) => a.assetType === type && !a.campusId);

  return (
    <div className="space-y-4">
      {campuses.length > 1 && (
        <div className="flex items-center gap-2 text-sm">
          <Label htmlFor="branding-scope">Showing</Label>
          <select id="branding-scope" className="h-9 rounded-md border bg-background px-2" value={scope} onChange={(e) => setScope(e.target.value)} data-testid="branding-campus-trigger">
            <option value="school">The whole school</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} only
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {BRANDING_ASSET_TYPES.map((t) => (
          <Slot key={`${t}-${scope}`} type={t} asset={current(t)} campusId={campusId} />
        ))}
      </div>
    </div>
  );
}

export function ThemeForm({ primaryHex, secondaryHex }: { primaryHex: string | null; secondaryHex: string | null }) {
  const [pending, startTransition] = useTransition();
  const [primary, setPrimary] = useState(primaryHex ?? '');
  const [secondary, setSecondary] = useState(secondaryHex ?? '');
  // Each colour's problem goes under it (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  const onSubmit = () => {
    const fd = new FormData();
    fd.set('primaryHex', primary);
    fd.set('secondaryHex', secondary);
    startTransition(async () => {
      const result = await setTenantTheme({ error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else toast.success('Colours saved.');
    });
  };

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-end gap-2" data-testid="tenant-theme-form">
        <div className="space-y-1">
          <Label htmlFor="theme-primary">Main colour</Label>
          <Input id="theme-primary" name="primaryHex" placeholder="#112233" className="h-9 w-28" value={primary} onChange={(e) => setPrimary(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="theme-secondary">Second colour</Label>
          <Input id="theme-secondary" name="secondaryHex" placeholder="#445566" className="h-9 w-28" value={secondary} onChange={(e) => setSecondary(e.target.value)} />
        </div>
        <Button type="button" size="sm" disabled={pending} onClick={onSubmit} data-testid="theme-save">
          Save colours
        </Button>
      </div>
    </FieldErrorsScope>
  );
}
