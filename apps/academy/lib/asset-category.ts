export const ASSET_CATEGORIES = ['furniture', 'it', 'lab', 'vehicle', 'building', 'other'] as const;

export const assetCategoryLabel = (c: string): string =>
  ({ furniture: 'Furniture', it: 'IT equipment', lab: 'Lab equipment', vehicle: 'Vehicle', building: 'Building', other: 'Other' })[c] ?? c;
