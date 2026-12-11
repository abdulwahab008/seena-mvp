/**
 * Form and input rules for school settings, branding and platform administration.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';

// Mirrors the `tenant_slug_format` CHECK constraint in
// supabase/migrations/20260729135955_foundation.sql — keep these in sync.
export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,49}$/;

export const slugSchema = z
  .string()
  .min(3, 'Must be at least 3 characters')
  .max(50, 'Must be at most 50 characters')
  .regex(SLUG_REGEX, 'Lowercase letters, numbers and hyphens only, must start with a letter or number');

export const provisionTenantSchema = z.object({
  slug: slugSchema,
  legalName: z.string().min(1, 'Required').max(200),
  ownerEmail: z.string().email('Must be a valid email address'),
});
export type ProvisionTenantInput = z.infer<typeof provisionTenantSchema>;

const pkrAmount = (msg: string) => z.coerce.number({ message: msg }).min(0, msg).max(1_000_000_000, msg);
export const expenseApprovalLimitsSchema = z
  .object({ campusId: z.string().uuid('Choose a campus'), selfMaxPkr: pkrAmount('Enter an amount'), principalMaxPkr: pkrAmount('Enter an amount') })
  .refine((v) => v.principalMaxPkr > v.selfMaxPkr, { message: 'The principal limit must be above the amount anyone can approve' });
export const pettyCashLimitsSchema = z
  .object({ accountId: z.string().uuid('Choose a petty cash account'), floatPkr: pkrAmount('Enter the float').refine((v) => v > 0, 'Enter the float'), txnCapPkr: pkrAmount('Enter the limit per payment').refine((v) => v > 0, 'Enter the limit per payment') })
  .refine((v) => v.txnCapPkr <= v.floatPkr, { message: 'The limit per payment cannot be above the float' });
export const settlementThresholdSchema = z.object({ thresholdPkr: pkrAmount('Enter an amount') });
export const tcNoDuesSchema = z.object({ required: z.enum(['yes', 'no'], { errorMap: () => ({ message: 'Choose yes or no' }) }) });
export const returnWindowSchema = z.object({ days: z.coerce.number({ message: 'Enter 0 to 90 days' }).int('Enter 0 to 90 days').min(0, 'Enter 0 to 90 days').max(90, 'Enter 0 to 90 days') });

// Mirrors create_branding_asset()'s own checks in
// supabase/migrations/20260731470000_tenant_branding_assets.sql.
export const BRANDING_ASSET_TYPES = ['logo', 'letterhead', 'signature', 'stamp'] as const;

// Mirrors create_branding_asset()'s v_min_width case exactly.
export const BRANDING_MIN_WIDTH_PX: Record<(typeof BRANDING_ASSET_TYPES)[number], number> = {
  logo: 600,
  letterhead: 1000,
  signature: 200,
  stamp: 200,
};

export const uploadBrandingAssetSchema = z.object({
  assetType: z.enum(BRANDING_ASSET_TYPES),
  campusId: z.string().uuid().optional(),
  widthPx: z.coerce.number().int().positive(),
  heightPx: z.coerce.number().int().positive(),
});
export type UploadBrandingAssetInput = z.infer<typeof uploadBrandingAssetSchema>;

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export const setTenantThemeSchema = z.object({
  primaryHex: z.string().regex(HEX_COLOR_REGEX, 'Use a 6-digit hex colour, e.g. #112233').optional().or(z.literal('')),
  secondaryHex: z.string().regex(HEX_COLOR_REGEX, 'Use a 6-digit hex colour, e.g. #112233').optional().or(z.literal('')),
});
export type SetTenantThemeInput = z.infer<typeof setTenantThemeSchema>;

// Mirrors global_search()'s own signature in
// supabase/migrations/20260801130000_system_wide_search.sql. The
// 2-character floor mirrors that function's own guard: one character
// trigram-matches most of the school.
export const globalSearchSchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 characters.').max(200),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type GlobalSearchInput = z.infer<typeof globalSearchSchema>;

// FR-A16. Both bounds mirror table CHECKs (chk_consent_window,
// chk_impersonation_window) rather than standing in for them — the database
// refuses a 30-day consent or a 90-minute session for service_role too.
export const grantImpersonationConsentSchema = z.object({
  /** Absent means tenant scope: any eligible user, for a school that cannot yet say which login is broken. */
  targetUserId: z.string().uuid().optional(),
  hours: z.coerce.number().int().min(1, 'Between 1 and 24 hours').max(24, 'Between 1 and 24 hours'),
});
export type GrantImpersonationConsentInput = z.infer<typeof grantImpersonationConsentSchema>;

export const revokeImpersonationConsentSchema = z.object({ consentId: z.string().uuid() });
export type RevokeImpersonationConsentInput = z.infer<typeof revokeImpersonationConsentSchema>;

export const startImpersonationSchema = z.object({
  targetUserId: z.string().uuid(),
  minutes: z.coerce.number().int().min(1, 'Between 1 and 60 minutes').max(60, 'Between 1 and 60 minutes'),
});
export type StartImpersonationInput = z.infer<typeof startImpersonationSchema>;

export const endImpersonationSchema = z.object({ sessionId: z.string().uuid().optional() });
export type EndImpersonationInput = z.infer<typeof endImpersonationSchema>;

// FR-S09: campus address printed on report letterhead.
export const campusAddressSchema = z.object({
  campusId: z.string().uuid('Choose a campus'),
  addressEn: z.string().trim().max(300, 'At most 300 characters').optional(),
  addressUr: z.string().trim().max(300, 'At most 300 characters').optional(),
});
export type CampusAddressInput = z.infer<typeof campusAddressSchema>;

// FR-T16: retention policy years per data category (Super Admin).
export const retentionPolicySchema = z.object({
  category: z.enum(['student_identity', 'student_name_gr', 'guardian_contact', 'fee_ledger']),
  years: z.number({ message: 'Enter the number of years' }).int('Whole years only').min(1, 'At least 1 year').max(50, 'At most 50 years'),
});
export type RetentionPolicyInput = z.infer<typeof retentionPolicySchema>;

// Audit HR-03: a legal hold keeps one student's records out of every purge until it is released.
export const retentionHoldSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number.').max(40, 'That GR number is too long.'),
  reason: z.string().trim().min(10, 'Say why these records must be kept (at least 10 characters).').max(500, 'Use at most 500 characters.'),
});
export type RetentionHoldInput = z.infer<typeof retentionHoldSchema>;

export const retentionReleaseSchema = z.object({
  holdId: z.string().uuid(),
  note: z.string().trim().min(10, 'Say why the hold can end (at least 10 characters).').max(500, 'Use at most 500 characters.'),
});
export type RetentionReleaseInput = z.infer<typeof retentionReleaseSchema>;

export const retentionCancelSchema = z.object({
  runId: z.string().uuid(),
  reason: z.string().trim().min(5, 'Say why the list is being cancelled.').max(300, 'Use at most 300 characters.'),
});
export type RetentionCancelInput = z.infer<typeof retentionCancelSchema>;
