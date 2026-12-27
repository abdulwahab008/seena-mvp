import { cache } from 'react';
import { supabaseServer } from '@/lib/supabase/server';
import { cachedFeatures, logFeatureResolveFailure, resolveFeatureSet, type FeatureSet } from '@/lib/features';

/**
 * The signed-in user's school's switches (Homework, Expenses, Transport and the smaller ones), for
 * a server component. Asked once per page however many gates and menus need it. If the read
 * fails, the last answer for that school is used, as the staff menu does (lib/features.ts).
 *
 * `known` is false only when the read failed and there is no earlier answer to fall back on. A
 * screen must not tell someone their module is "switched off" on the strength of that: it lets the
 * page through, and the database (which checks the switch itself on every read and write) decides.
 */
export const schoolFeatureState = cache(async (): Promise<{ features: FeatureSet; known: boolean }> => {
  const supabase = await supabaseServer({ failedReads: 'return' });
  const { data: verified } = await supabase.auth.getClaims();
  const tenantId = typeof verified?.claims.tenant_id === 'string' ? verified.claims.tenant_id : '';
  const { data, error } = await supabase.rpc('resolved_features');
  const hadEarlierAnswer = cachedFeatures(tenantId) !== undefined;
  const { features, stale } = resolveFeatureSet(tenantId, data, error);
  if (stale) logFeatureResolveFailure(tenantId, error);
  return { features, known: !stale || hadEarlierAnswer };
});

export async function schoolFeatures(): Promise<FeatureSet> {
  return (await schoolFeatureState()).features;
}
