import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ASSET_CATEGORIES, assetCategoryLabel } from '@/lib/asset-category';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/action-form';
import { pkr } from '@/lib/rpc-action';
import { pickActiveCampus } from '@/lib/campus-context';
import { createAssetAction, disposeAssetAction, runDepreciationAction } from './actions';
import { allRows } from '@/lib/supabase/all-rows';
import { frameCampuses } from '@/lib/frame';
import { SortableHead } from '@/components/ui/list-controls';
import { listHref, parseSort, sortParam, sortRows } from '@/lib/list-controls';

export const metadata = { title: 'Asset register' };

// The columns a heading sorts by (audit UX-07). The register is read in full, so the order is
// applied to the rows in hand.
const SORT_KEYS = ['tag', 'name', 'cost', 'accumulated', 'nbv', 'status'] as const;
const DEFAULT_SORT = { key: 'tag', dir: 'asc' } as const;

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ sort?: string }> }) {
  const sp = await searchParams;
  const sort = parseSort(sp.sort, SORT_KEYS, DEFAULT_SORT);
  const sortHref = (order: string) => listHref('/assets', sp, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order });
  const supabase = await supabaseServer();
  const [{ data: assets }, { data: campuses }] = await Promise.all([
    // The whole register: every chair and desk is a row, and the totals are added up from them.
    allRows((from, to) =>
      supabase
        .from('v_asset_register')
        .select('asset_id, tag_no, name, category, capitalised_cost, accumulated_depreciation, net_book_value, status, method, campus_id')
        .order('tag_no')
        .order('asset_id')
        .range(from, to),
    ),
    frameCampuses('name'),
  ]);
  const live = (assets ?? []).filter((a) => a.status === 'active' || a.status === 'in_repair');
  const shown = sortRows(assets ?? [], sort, {
    tag: (a) => a.tag_no,
    name: (a) => a.name,
    cost: (a) => a.capitalised_cost,
    accumulated: (a) => a.accumulated_depreciation,
    nbv: (a) => a.net_book_value,
    status: (a) => a.status,
  });
  const monthDefault = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Asset register"
        description="Every capitalised asset has a tag and depreciates itself monthly (straight line or reducing balance). The final instalment is the remainder, so net book value ends at exactly the salvage value. Running a month twice posts nothing."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Assets</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto text-sm">
          <Table data-testid="asset-table">
            <TableHeader>
              <TableRow>
                <SortableHead label="Tag" column="tag" sort={sort} href={sortHref} />
                <SortableHead label="Name" column="name" sort={sort} href={sortHref} />
                <TableHead>Method</TableHead>
                <SortableHead label="Cost" column="cost" sort={sort} href={sortHref} firstDir="desc" numeric />
                <SortableHead label="Accumulated" column="accumulated" sort={sort} href={sortHref} firstDir="desc" numeric />
                <SortableHead label="Net book value" column="nbv" sort={sort} href={sortHref} firstDir="desc" numeric />
                <SortableHead label="Status" column="status" sort={sort} href={sortHref} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((a) => (
                <TableRow key={a.asset_id} data-testid="asset-row">
                  <TableCell className="font-mono">
                    <Link href={`/assets/${a.asset_id}`} className="underline">
                      {a.tag_no}
                    </Link>
                  </TableCell>
                  <TableCell>{a.name}</TableCell>
                  <TableCell>{a.method === 'SL' ? 'Straight line' : 'Reducing balance'}</TableCell>
                  <TableCell className="text-right">{pkr(a.capitalised_cost)}</TableCell>
                  <TableCell className="text-right">{pkr(a.accumulated_depreciation)}</TableCell>
                  <TableCell className="text-right" data-testid={`nbv-${a.tag_no}`}>
                    {pkr(a.net_book_value)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={a.status === 'active' ? 'success' : 'outline'}>{(a.status ?? '').replace('_', ' ')}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {(assets ?? []).length === 0 && <p className="text-muted-foreground">No assets registered yet.</p>}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Register an asset</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm
              testId="asset-form"
              submitLabel="Register asset"
              action={createAssetAction}
              fields={[
                { name: 'campusId', label: 'Campus', type: 'select', required: true, defaultValue: (await pickActiveCampus(campuses))?.id, options: (campuses ?? []).map((c) => ({ value: c.id, label: c.name })) },
                { name: 'tagNo', label: 'Tag number' },
                { name: 'name', label: 'Name' },
                { name: 'category', label: 'Category', type: 'select', required: true, options: ASSET_CATEGORIES.map((c) => ({ value: c, label: assetCategoryLabel(c) })) },
                { name: 'purchasedOn', label: 'Purchased on', type: 'date' },
                { name: 'costPkr', label: 'Capitalised cost (PKR)', type: 'number' },
                { name: 'lifeMonths', label: 'Useful life (months)', type: 'number' },
                { name: 'salvagePkr', label: 'Salvage value (PKR)', type: 'number', defaultValue: '0' },
                { name: 'method', label: 'Method', type: 'select', required: true, defaultValue: 'SL', options: [{ value: 'SL', label: 'Straight line' }, { value: 'RB', label: 'Reducing balance' }] },
                { name: 'rate', label: 'Annual rate % (reducing balance)', type: 'number' },
              ]}
            />
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Run monthly depreciation</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm
                testId="dep-form"
                submitLabel="Run depreciation"
                action={runDepreciationAction}
                resetOnSuccess={false}
                fields={[{ name: 'period', label: 'Month (YYYY-MM)', defaultValue: monthDefault }]}
              />
              <p className="mt-2 text-xs text-muted-foreground">Also runs automatically on the 2nd of each month for the month just closed.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Dispose of an asset</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm
                testId="dispose-form"
                submitLabel="Dispose"
                action={disposeAssetAction}
                fields={[
                  { name: 'assetId', label: 'Asset', type: 'select', required: true, options: live.map((a) => ({ value: a.asset_id ?? '', label: `${a.tag_no} · ${a.name}` })) },
                  { name: 'disposedOn', label: 'Disposed on', type: 'date' },
                  { name: 'proceedsPkr', label: 'Sale proceeds (PKR)', type: 'number', defaultValue: '0' },
                  { name: 'writeOff', label: 'Write off (no proceeds)', type: 'checkbox' },
                ]}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
