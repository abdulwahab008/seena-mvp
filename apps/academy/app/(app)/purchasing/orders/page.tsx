import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { pkr } from '@/lib/rpc-action';
import { ReceiptForm } from '../purchasing-forms';

export const metadata = { title: 'Purchase orders and goods receipts' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

const COLUMNS = 'id, po_no, status, ordered_at, campus_id, vendor:vendor_id(name)';
/** Orders still waiting for goods. */
const OPEN = ['open', 'partially_fulfilled'] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  // Orders still waiting for goods are all shown first, so a delivery can be received against any
  // of them; fulfilled and cancelled ones are paged after them (audit UX-07). The latest 40 used to
  // be read, so an old order still short dropped out of sight.
  const [{ data: open }, { rows: closed, window }, stores] = await Promise.all([
    allRows((from, to) => supabase.from('purchase_order').select(COLUMNS).in('status', OPEN).order('ordered_at', { ascending: false }).order('id').range(from, to)),
    readPage(
      (from, to) =>
        supabase.from('purchase_order').select(COLUMNS, { count: 'exact' }).not('status', 'in', `(${OPEN.join(',')})`).order('ordered_at', { ascending: false }).order('id').range(from, to),
      sp.page,
    ),
    supabase.from('inv_store').select('id, name, campus_id, campus:campus_id(name)').order('name'),
  ]);
  const orders = { data: [...open, ...closed] };
  // The lines of the orders shown, and only theirs (every line of every order used to be read,
  // and past 1,000 lines an order showed none).
  const lines = await allRowsFor(
    orders.data.map((o) => o.id),
    (ids, from, to) =>
      supabase.from('v_purchase_order_line').select('po_line_id, po_id, description, qty_ordered, qty_received, shortfall, unit_cost').in('po_id', ids).order('po_line_id').range(from, to),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase orders and goods receipts"
        description="Receive what actually arrived. A short delivery keeps the order open and shows the shortfall; stock is posted for the quantity received, not the quantity ordered."
      />
      {orders.data.length === 0 && (
        <EmptyState
          title="No purchase orders yet"
          description="An order is made when an approved requisition is converted."
          action={
            <Button asChild variant="outline">
              <Link href="/purchasing">Go to Requisitions</Link>
            </Button>
          }
        />
      )}
      {orders.data.map((o) => {
        const poLines = lines.data.filter((l) => l.po_id === o.id);
        const campusStores = (stores.data ?? []).filter((s) => s.campus_id === o.campus_id).map((s) => ({ value: s.id, label: `${one(s.campus)?.name ?? ''} · ${s.name}` }));
        return (
          <Card key={o.id} data-testid="po-card">
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-base">
                <span>
                  <span className="font-mono">{o.po_no}</span> · {one(o.vendor)?.name}
                </span>
                <Badge data-testid="po-status" variant={o.status === 'fulfilled' ? 'success' : 'outline'}>
                  {o.status.replace('_', ' ')}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {poLines.map((l) => (
                <p key={l.po_line_id} data-testid="po-line">
                  {l.description}: ordered {Number(l.qty_ordered)}, received {Number(l.qty_received)}
                  {Number(l.shortfall) > 0 ? <span className="text-destructive" data-testid="po-shortfall"> · short by {Number(l.shortfall)}</span> : ''} · {pkr(l.unit_cost)} each
                </p>
              ))}
              {o.status !== 'fulfilled' && o.status !== 'cancelled' && (
                <ReceiptForm
                  poId={o.id}
                  stores={campusStores}
                  lines={poLines.map((l) => ({ poLineId: l.po_line_id ?? '', description: l.description ?? '', shortfall: Number(l.shortfall) }))}
                />
              )}
            </CardContent>
          </Card>
        );
      })}
      <Pager window={window} hrefFor={(page) => listHref('/purchasing/orders', sp, { page: page > 1 ? String(page) : undefined })} what="fulfilled and cancelled orders" />
    </div>
  );
}
