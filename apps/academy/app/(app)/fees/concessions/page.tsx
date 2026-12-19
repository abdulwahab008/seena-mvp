import { supabaseServer } from '@/lib/supabase/server';
import { Foldaway } from '@/components/ui/foldaway';
import { CreateSchemeForm } from './create-scheme-form';
import { SchemeList, type SchemeRow } from './scheme-list';
import { FeePolicyForm } from './fee-policy-form';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Concession schemes' };

export default async function ConcessionsPage() {
  const supabase = await supabaseServer();

  const [{ data: feeHeads }, { data: schemes }, { data: policy }] = await Promise.all([
    supabase.from('fee_head').select('id, code, name_en').eq('is_active', true).order('code'),
    supabase
      .from('concession_scheme')
      .select('id, code, name_en, name_ur, calc_type, value, applicable_head_ids, requires_document, is_active')
      .order('code'),
    supabase.from('fee_policy').select('max_stacked_concession_pct').maybeSingle(),
  ]);

  const headNameById = new Map((feeHeads ?? []).map((h) => [h.id, h.name_en]));
  const rows: SchemeRow[] = (schemes ?? []).map((s) => ({
    id: s.id,
    code: s.code,
    name_en: s.name_en,
    name_ur: s.name_ur,
    calc_type: s.calc_type,
    value: s.value,
    requires_document: s.requires_document,
    is_active: s.is_active,
    headNames: s.applicable_head_ids.map((id: string) => headNameById.get(id) ?? 'Unknown'),
  }));

  return (
    <div className="space-y-6">
      <PageHeader title="Concession schemes" description="The schemes concession awards are made under. Applicability is per fee head, never global." />
      <Foldaway title="Fee policy" hint={policy?.max_stacked_concession_pct == null ? 'No ceiling set' : `At most ${policy.max_stacked_concession_pct}% off one fee line`} data-testid="fee-policy">
        <p className="mb-3 text-sm text-muted-foreground">
          The ceiling combined concessions on one fee line can never exceed, applied by the monthly challan job itself.
        </p>
        <FeePolicyForm maxStackedConcessionPct={policy?.max_stacked_concession_pct ?? null} />
      </Foldaway>
      <Foldaway title="Add a scheme" startOpen={rows.length === 0} data-testid="scheme-add">
        <CreateSchemeForm feeHeads={feeHeads ?? []} />
      </Foldaway>
      <SchemeList schemes={rows} />
    </div>
  );
}
