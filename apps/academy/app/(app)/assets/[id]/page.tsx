import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { assetCategoryLabel } from '@/lib/asset-category';
import { formatDatePk } from '@/lib/dates';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { pkr } from '@/lib/rpc-action';
import { Pager, LatestOnly } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Asset' };

export default async function AssetLedgerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const { data: asset } = await supabase
    .from('v_asset_register')
    .select('asset_id, tag_no, name, category, purchased_on, capitalised_cost, useful_life_months, salvage_value, method, rate, status, accumulated_depreciation, net_book_value')
    .eq('asset_id', id)
    .maybeSingle();
  if (!asset) notFound();
  const { data: ledger } = await supabase.from('v_asset_ledger').select('lifetime_maintenance, capital_improvements, next_service_due').eq('asset_id', id).maybeSingle();
  const { data: repairs } = await supabase.from('asset_maintenance').select('id, reported_on, fault, cost, is_capitalised').eq('asset_id', id).order('reported_on', { ascending: false }).limit(20);
  // One entry a month, and a period is posted once per asset, so it orders the pages on its own.
  const { rows: entries, window } = await readPage(
    (from, to) => supabase.from('asset_depreciation_entry').select('period, amount, opening_wdv, closing_wdv', { count: 'exact' }).eq('asset_id', id).order('period', { ascending: false }).range(from, to),
    sp.page,
    60,
  );

  return (
    <div className="space-y-6">
      <PageHeader title={`${asset.tag_no} · ${asset.name}`} description={`${asset.category ? assetCategoryLabel(asset.category) : 'Uncategorised'} · purchased ${asset.purchased_on ? formatDatePk(asset.purchased_on) : 'date not recorded'} · ${asset.method === 'SL' ? `straight line over ${asset.useful_life_months} months` : `reducing balance at ${asset.rate}% a year`}`} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>Asset ledger</span>
            <Badge variant={asset.status === 'active' ? 'success' : 'outline'}>{(asset.status ?? '').replace('_', ' ')}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-3" data-testid="asset-ledger">
          <div>
            <p className="text-muted-foreground">Capitalised cost</p>
            <p data-testid="ledger-cost" className="font-medium">
              {pkr(asset.capitalised_cost)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Accumulated depreciation</p>
            <p className="font-medium">{pkr(asset.accumulated_depreciation)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Net book value</p>
            <p data-testid="ledger-nbv" className="font-medium">
              {pkr(asset.net_book_value)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Salvage value</p>
            <p className="font-medium">{pkr(asset.salvage_value)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Lifetime maintenance</p>
            <p data-testid="ledger-maintenance" className="font-medium">
              {pkr(ledger?.lifetime_maintenance)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Capital improvements</p>
            <p className="font-medium">{pkr(ledger?.capital_improvements)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Next service due</p>
            <p className="font-medium">{ledger?.next_service_due ?? '—'}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Repairs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {(repairs ?? []).length === 0 && <p className="text-muted-foreground">No repairs logged.</p>}
          {(repairs ?? []).map((r) => (
            <p key={r.id}>
              {r.reported_on} · {r.fault} · {pkr(r.cost)}
              {r.is_capitalised ? ' (capital improvement)' : ''}
            </p>
          ))}
          <LatestOnly shown={(repairs ?? []).length} limit={20} what="repairs" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Depreciation schedule</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto text-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Opening</TableHead>
                <TableHead className="text-right">Depreciation</TableHead>
                <TableHead className="text-right">Closing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow key={e.period} data-testid="dep-row">
                  <TableCell>{e.period.slice(0, 7)}</TableCell>
                  <TableCell className="text-right">{pkr(e.opening_wdv)}</TableCell>
                  <TableCell className="text-right">{pkr(e.amount)}</TableCell>
                  <TableCell className="text-right">{pkr(e.closing_wdv)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {entries.length === 0 && <p className="text-muted-foreground">No depreciation has been posted yet.</p>}
        </CardContent>
      </Card>
      <Pager window={window} what="months of depreciation" hrefFor={(p) => listHref(`/assets/${id}`, sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
