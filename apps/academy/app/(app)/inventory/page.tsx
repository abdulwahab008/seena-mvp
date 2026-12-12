import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/action-form';
import { pkr } from '@/lib/rpc-action';
import { STOCK_REASON_CODES } from '@/lib/validation/inventory';
import { createItem, createStore, postStockTake, receiveStock, transferStock, updateItem } from './actions';
import { pickActiveCampus } from '@/lib/campus-context';
import { allRows } from '@/lib/supabase/all-rows';
import { canKeepStock, canMoveStock, VIEW_ONLY_STOCK } from '@/lib/stores-access';
import { frameActor, frameCampuses } from '@/lib/frame';
import { SortableHead } from '@/components/ui/list-controls';
import { listHref, parseSort, sortParam, sortRows } from '@/lib/list-controls';

export const metadata = { title: 'Stores and stock' };

// The columns a heading sorts by (audit UX-07); one order for every store's table, with On hand
// taken from that store.
const SORT_KEYS = ['code', 'item', 'onhand', 'reorder', 'price'] as const;
const DEFAULT_SORT = { key: 'code', dir: 'asc' } as const;

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ sort?: string }> }) {
  const sp = await searchParams;
  const sort = parseSort(sp.sort, SORT_KEYS, DEFAULT_SORT);
  const sortHref = (order: string) => listHref('/inventory', sp, { sort: order === sortParam(DEFAULT_SORT) ? undefined : order });
  const supabase = await supabaseServer();
  const [actor, stores, items, onHand, classes, subjects, campuses, alerts] = await Promise.all([
    frameActor(),
    supabase.from('inv_store').select('id, name, campus_id, campus:campus_id(name)').order('name'),
    // Both in full: an item (or its count in a store) past the first 1,000 rows read as "none in stock".
    allRows((from, to) =>
      supabase.from('inv_item').select('id, item_code, name, category, size, uom, reorder_level, sale_price, active').order('item_code').order('id').range(from, to),
    ),
    allRows((from, to) => supabase.from('v_stock_on_hand').select('store_id, item_id, on_hand, movement_count').order('store_id').order('item_id').range(from, to)),
    supabase.from('class_level').select('id, name_en').eq('is_active', true).order('ordinal'),
    supabase.from('subject').select('id, name_en').order('name_en'),
    frameCampuses('name'),
    supabase.from('inv_reorder_alert').select('store_id, item_id, on_hand, reorder_level').is('resolved_at', null),
  ]);
  // Which forms to show. The database functions behind them make the same decision (lib/stores-access.ts).
  const keepsStock = canKeepStock(actor?.role);
  const movesStock = canMoveStock(actor?.role);
  const storeRows = stores.data ?? [];
  const itemRows = items.data ?? [];
  const balance = new Map((onHand.data ?? []).map((r) => [`${r.store_id}:${r.item_id}`, r]));
  const alerted = new Set((alerts.data ?? []).map((a) => `${a.store_id}:${a.item_id}`));
  const storeOptions = storeRows.map((s) => ({ value: s.id, label: `${one(s.campus)?.name ?? 'Campus'} · ${s.name}` }));
  const itemOptions = itemRows.filter((i) => i.active).map((i) => ({ value: i.id, label: `${i.item_code} · ${i.name}${i.size ? ` (${i.size})` : ''}` }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Stores and stock"
        description="Uniform, textbook and stationery stock is an immutable ledger of movements per campus store. On-hand is always the sum of movements; a stock-take variance is posted as a new adjustment row, never an edit."
      />

      {storeRows.length === 0 && (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground" data-testid="no-store">
            No store has been set up yet.{keepsStock ? ' Create one for a campus below.' : ''}
          </CardContent>
        </Card>
      )}

      {storeRows.map((s) => (
        <Card key={s.id} data-testid="store-card">
          <CardHeader>
            <CardTitle className="text-base">
              {one(s.campus)?.name ?? 'Campus'} · {s.name}
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto text-sm">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Code" column="code" sort={sort} href={sortHref} />
                  <SortableHead label="Item" column="item" sort={sort} href={sortHref} />
                  <TableHead>Size</TableHead>
                  <SortableHead label="On hand" column="onhand" sort={sort} href={sortHref} firstDir="desc" numeric />
                  <SortableHead label="Reorder at" column="reorder" sort={sort} href={sortHref} firstDir="desc" numeric />
                  <SortableHead label="Price" column="price" sort={sort} href={sortHref} firstDir="desc" numeric />
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortRows(itemRows, sort, {
                  code: (i) => i.item_code,
                  item: (i) => i.name,
                  onhand: (i) => Number(balance.get(`${s.id}:${i.id}`)?.on_hand ?? 0),
                  reorder: (i) => Number(i.reorder_level),
                  price: (i) => (i.sale_price === null ? null : Number(i.sale_price)),
                }).map((i) => {
                  const b = balance.get(`${s.id}:${i.id}`);
                  const qty = Number(b?.on_hand ?? 0);
                  return (
                    <TableRow key={i.id} data-testid="stock-row">
                      <TableCell className="font-mono">{i.item_code}</TableCell>
                      <TableCell>
                        {i.name} {!i.active && <Badge variant="outline">Inactive</Badge>}
                      </TableCell>
                      <TableCell>{i.size ?? '—'}</TableCell>
                      <TableCell className="text-right" data-testid={`on-hand-${i.item_code}`}>
                        {qty}
                      </TableCell>
                      <TableCell className="text-right">{Number(i.reorder_level)}</TableCell>
                      <TableCell className="text-right">{pkr(i.sale_price)}</TableCell>
                      <TableCell>{alerted.has(`${s.id}:${i.id}`) && <Badge variant="outline">Reorder</Badge>}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {itemRows.length === 0 && <p className="text-muted-foreground">No items yet.</p>}
          </CardContent>
        </Card>
      ))}

      {!keepsStock && (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground" data-testid="stock-view-only">
          {VIEW_ONLY_STOCK}
        </p>
      )}
      {keepsStock && (
      <div className="grid gap-6 lg:grid-cols-2" data-testid="stock-forms">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add an item</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm
              testId="item-form"
              submitLabel="Add item"
              action={createItem}
              fields={[
                { name: 'itemCode', label: 'Item code', required: true },
                { name: 'name', label: 'Name', required: true },
                { name: 'category', label: 'Category', type: 'select', required: true, options: ['uniform', 'textbook', 'stationery', 'consumable'].map((c) => ({ value: c, label: c })) },
                { name: 'size', label: 'Size (uniforms)' },
                { name: 'uom', label: 'Unit of measure', defaultValue: 'pcs' },
                { name: 'classId', label: 'Class (textbooks)', type: 'select', options: (classes.data ?? []).map((c) => ({ value: c.id, label: c.name_en })) },
                { name: 'subjectId', label: 'Subject (textbooks)', type: 'select', options: (subjects.data ?? []).map((c) => ({ value: c.id, label: c.name_en })) },
                { name: 'reorderLevel', label: 'Reorder level', type: 'number', defaultValue: '0' },
                { name: 'salePricePkr', label: 'Sale price (PKR)', type: 'number', defaultValue: '0' },
              ]}
            />
          </CardContent>
        </Card>

        <div className="space-y-6">
          {itemRows.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Edit an item</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm
                  testId="item-edit-form"
                  submitLabel="Save item"
                  action={updateItem}
                  fields={[
                    {
                      name: 'itemId',
                      label: 'Item',
                      type: 'select',
                      required: true,
                      options: itemRows.map((i) => ({ value: i.id, label: `${i.item_code} · ${i.name}${i.size ? ` (${i.size})` : ''} · ${pkr(i.sale_price)}${i.active ? '' : ' · inactive'}` })),
                    },
                    { name: 'name', label: 'New name (blank keeps it)' },
                    { name: 'salePricePkr', label: 'New sale price (PKR)', type: 'number' },
                    { name: 'reorderLevel', label: 'New reorder level', type: 'number' },
                    { name: 'active', label: 'Status', type: 'select', options: [{ value: 'yes', label: 'Active' }, { value: 'no', label: 'Inactive (stop selling)' }] },
                  ]}
                />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Receive stock</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm
                testId="receipt-form"
                submitLabel="Receive"
                action={receiveStock}
                fields={[
                  { name: 'storeId', label: 'Store', type: 'select', required: true, options: storeOptions },
                  { name: 'itemId', label: 'Item', type: 'select', required: true, options: itemOptions },
                  { name: 'qty', label: 'Quantity', type: 'number' },
                  { name: 'unitCostPkr', label: 'Unit cost (PKR)', type: 'number' },
                ]}
              />
            </CardContent>
          </Card>
          {movesStock && storeRows.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Move stock between stores</CardTitle>
              </CardHeader>
              <CardContent>
                <ActionForm
                  testId="transfer-form"
                  submitLabel="Move stock"
                  action={transferStock}
                  fields={[
                    { name: 'fromStoreId', label: 'From store', type: 'select', required: true, options: storeOptions },
                    { name: 'toStoreId', label: 'To store', type: 'select', required: true, options: storeOptions },
                    { name: 'itemId', label: 'Item', type: 'select', required: true, options: itemOptions },
                    { name: 'qty', label: 'Quantity', type: 'number' },
                  ]}
                />
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Physical stock take</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm
                testId="take-form"
                submitLabel="Post variance"
                action={postStockTake}
                fields={[
                  { name: 'storeId', label: 'Store', type: 'select', required: true, options: storeOptions },
                  { name: 'itemId', label: 'Item', type: 'select', required: true, options: itemOptions },
                  { name: 'counted', label: 'Counted quantity', type: 'number' },
                  { name: 'reasonCode', label: 'Reason', type: 'select', required: true, options: STOCK_REASON_CODES.map((c) => ({ value: c, label: c.charAt(0) + c.slice(1).toLowerCase().replace('_', ' ') })) },
                ]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add a store</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm
                testId="store-form"
                submitLabel="Add store"
                action={createStore}
                fields={[
                  { name: 'campusId', label: 'Campus', type: 'select', required: true, defaultValue: (await pickActiveCampus(campuses.data))?.id, options: (campuses.data ?? []).map((c) => ({ value: c.id, label: c.name })) },
                  { name: 'name', label: 'Store name', defaultValue: 'Main Store' },
                ]}
              />
            </CardContent>
          </Card>
        </div>
      </div>
      )}
    </div>
  );
}
