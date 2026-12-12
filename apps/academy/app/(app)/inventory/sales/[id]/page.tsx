import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { pkr } from '@/lib/rpc-action';
import { PrintButton } from './print-button';
import { formatDateTimePk } from '@/lib/dates';
import { ActionForm } from '@/components/action-form';
import { canSellAtCounter } from '@/lib/stores-access';
import { frameActor } from '@/lib/frame';
import { returnItemAction } from '../actions';

export const metadata = { title: 'Sale' };

type Receipt = {
  serial: string;
  doc_type: 'sale' | 'credit_note';
  sold_at: string;
  settlement: 'cash' | 'fee_ledger';
  total_paisa: number;
  student: { gr_number: string; name: string; class: string | null };
  lines: { item_id: string; item_code: string; name: string; size: string | null; qty: number; unit_price_paisa: number; amount_paisa: number; from_package: boolean }[];
};

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('get_sale_receipt', { p_sale_id: id });
  if (error || !data) notFound();
  const r = data as unknown as Receipt;
  // A sale can be returned from its own receipt, however old (audit UX-07: the form on the sales
  // page offers the latest 25 only). return_sale_items() makes the same decision as this check.
  const canReturn = r.doc_type === 'sale' && canSellAtCounter((await frameActor())?.role);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/inventory/sales" className="text-sm text-muted-foreground hover:underline print:hidden">
        ← All counter sales
      </Link>
      <Card data-testid="receipt">
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>{r.doc_type === 'credit_note' ? 'Credit note' : 'Sale receipt'}</span>
            <span className="font-mono" data-testid="receipt-serial">
              {r.serial}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div data-testid="receipt-student">
            <p>
              {r.student.name} · GR {r.student.gr_number}
            </p>
            <p className="text-muted-foreground">
              {r.student.class ? (/^class\b/i.test(r.student.class) ? r.student.class : `Class ${r.student.class}`) : 'No class'} · {formatDateTimePk(r.sold_at)} · {r.settlement === 'cash' ? 'Cash' : 'Charged to fee'}
            </p>
          </div>
          <Table>
            <TableBody>
              {r.lines.map((l) => (
                <TableRow key={l.item_id}>
                  <TableCell>
                    {l.name}
                    {l.size ? ` (${l.size})` : ''}
                    {l.from_package ? ' · from admission package' : ''}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right text-muted-foreground">
                    {Number(l.qty)} × {pkr(l.unit_price_paisa)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">{pkr(l.amount_paisa)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-right text-base font-semibold" data-testid="receipt-total">
            Total {pkr(r.total_paisa)}
          </p>
        </CardContent>
      </Card>
      <PrintButton />
      {canReturn && (
        <Card className="print:hidden">
          <CardHeader>
            <CardTitle className="text-base">Return an item</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm
              testId="receipt-return-form"
              submitLabel="Issue credit note"
              action={returnItemAction}
              fields={[
                { name: 'saleId', label: 'Receipt', type: 'hidden', defaultValue: id },
                { name: 'itemId', label: 'Item', type: 'select', required: true, options: r.lines.map((l) => ({ value: l.item_id, label: `${l.item_code} · ${l.name}${l.size ? ` (${l.size})` : ''}` })) },
                { name: 'qty', label: 'Quantity', type: 'number', defaultValue: '1' },
              ]}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
