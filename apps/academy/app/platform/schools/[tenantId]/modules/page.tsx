import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ArrowLeft } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FeatureFlagsView, type FlagRow, type PlanOption } from '@/app/(app)/feature-flags/feature-flags-view';

export const metadata = { title: 'Plan and modules' };

// The plan and modules of one school, for the platform team. A school sees the same list read-only
// at /feature-flags; only a platform admin can change it (set_tenant_plan and set_tenant_feature
// check the platform_admin table, and app/platform/layout.tsx hides this page from everyone else).
export default async function SchoolModulesPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!z.string().uuid().safeParse(tenantId).success) notFound();

  const supabase = await supabaseServer();
  const [{ data: schools }, { data: catalogue }, { data: resolved }, { data: plans }, { data: subscription }, { data: overrides }] =
    await Promise.all([
      supabase.rpc('platform_list_tenants'),
      supabase.from('feature_flag').select('code, label, description, is_beta').order('code'),
      supabase.rpc('resolved_features', { p_tenant_id: tenantId }),
      supabase.from('plan').select('code, name').order('rank'),
      supabase.from('tenant_subscription').select('plan_code').is('valid_to', null).eq('tenant_id', tenantId).maybeSingle(),
      supabase.from('tenant_feature_override').select('feature_code, enabled').eq('tenant_id', tenantId),
    ]);

  const school = (schools ?? []).find((s) => s.id === tenantId);
  if (!school) notFound();

  const resolvedMap = (resolved ?? {}) as Record<string, boolean>;
  const overrideMap = new Map((overrides ?? []).map((o) => [o.feature_code as string, o.enabled as boolean] as const));
  const rows: FlagRow[] = (catalogue ?? []).map((f) => ({
    code: f.code as string,
    label: f.label as string,
    description: (f.description as string | null) ?? '',
    isBeta: f.is_beta as boolean,
    enabled: resolvedMap[f.code as string] === true,
    override: overrideMap.has(f.code as string) ? (overrideMap.get(f.code as string) as boolean) : null,
  }));
  const planName = plans?.find((p) => p.code === subscription?.plan_code)?.name ?? 'No plan';

  return (
    <div className="space-y-6" data-testid="school-modules">
      <Button asChild variant="ghost" size="sm" className="-ms-2">
        <Link href="/platform">
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
          All schools
        </Link>
      </Button>
      <PageHeader
        title={`Plan and modules: ${school.name}`}
        description="Switch a module on or off for this school. Turning one off hides it and refuses writes at the database. It never deletes anything, so switching it back on restores everything as it was."
        actions={<Badge data-testid="plan-badge">{planName}</Badge>}
      />
      <FeatureFlagsView
        tenantId={tenantId}
        rows={rows}
        plans={(plans ?? []) as PlanOption[]}
        planCode={(subscription?.plan_code as string | undefined) ?? ''}
        canEdit
      />
    </div>
  );
}
