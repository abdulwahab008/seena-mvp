/**
 * Which branding pictures the session-less route (/api/branding-asset/<id>) hands out.
 *
 * A logo and a letterhead are printed on everything a school sends out; they are public in every
 * sense that matters. A signature and a stamp are what a forger needs. The route is reachable
 * without signing in (a parent opening a document has no session), so the kind decides.
 */
export const OPEN_BRANDING_KINDS = ['logo', 'letterhead'] as const;

/** Roles that are members of a school but not its staff. */
const NOT_STAFF = new Set(['parent', 'student']);

type Asset = { asset_type: string; tenant_id: string };
type Viewer = { tenantId: string; role: string } | null;

/** `viewer` is null for a caller with no session. */
export function mayOpenBrandingAsset(asset: Asset, viewer: Viewer): boolean {
  if ((OPEN_BRANDING_KINDS as readonly string[]).includes(asset.asset_type)) return true;
  if (!viewer) return false;
  return viewer.tenantId === asset.tenant_id && !NOT_STAFF.has(viewer.role);
}
