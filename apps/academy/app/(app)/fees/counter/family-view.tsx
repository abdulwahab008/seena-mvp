'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import type { SavePayment } from './payment-desk';
import { lookupFamily, type FamilyChild } from './family-actions';
import { COUNTER_PAYMENT_MODES } from '@/lib/validation/common';
import { formatPkr } from '@/lib/challan/html';
import { formatDatePk } from '@/lib/dates';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const searchSchema = z.object({ query: z.string().trim().min(1, 'Enter a family number, CNIC, mobile or GR number') });
const paySchema = z.object({
  amountRupees: z.coerce.number().positive('Enter an amount'),
  mode: z.enum(COUNTER_PAYMENT_MODES),
  referenceNo: z.string().trim().max(100).optional(),
});
type PayValues = z.infer<typeof paySchema>;

const SELECT = 'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const MODE_LABEL: Record<string, string> = { cash: 'Cash', bank_challan: 'Bank challan', online: 'Online', cheque: 'Cheque', adjustment: 'Adjustment' };

type Receipt = { receipt_no: string; student_name: string; amount_paisa: number; is_replay: boolean };

export function FamilyCounterView({ save }: { save: SavePayment }) {
  const [pending, startTransition] = useTransition();
  const [children, setChildren] = useState<FamilyChild[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [another, setAnother] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());
  const search = useForm<z.infer<typeof searchSchema>>({ resolver: zodResolver(searchSchema) });
  const pay = useForm<z.input<typeof paySchema>, unknown, PayValues>({ resolver: zodResolver(paySchema), defaultValues: { mode: 'cash' } });

  const family = children[0];
  const total = children.reduce((sum, c) => sum + Math.max(c.balance_paisa, 0), 0);

  // A different search must never leave the old family's payment form active.
  const clearFamily = () => {
    setChildren([]);
    setReceipts([]);
    setAnother(false);
    setRefreshFailed(false);
  };

  const onSearch = search.handleSubmit(({ query }) =>
    startTransition(async () => {
      const r = await lookupFamily(query).catch(() => null);
      clearFamily();
      if (!r) return void toast.error('Could not look up this family. Check your connection and try again.');
      setChildren(r.children);
      if (r.error) return void toast.error(r.error);
      const due = r.children.reduce((s, c) => s + Math.max(c.balance_paisa, 0), 0);
      pay.reset({ mode: 'cash', amountRupees: due / 100, referenceNo: '' });
      setIdemKey(crypto.randomUUID());
    }),
  );

  const onPay = pay.handleSubmit((v) =>
    startTransition(async () => {
      if (!family || pending || (receipts.length && !another)) return;
      const cents = Math.round(v.amountRupees * 100);
      if (cents > total) {
        pay.setError('amountRupees', { message: 'That is more than the family owes.' }, { shouldFocus: true });
        return;
      }
      const r = await save({
        kind: 'family', target: family.family_group_id, number: String(family.family_no), amount: v.amountRupees,
        mode: v.mode, reference: v.referenceNo, key: idemKey,
      });
      if (!r || r.kind !== 'family') return;
      if (r.error) return void toast.error(r.error);
      pay.reset({ amountRupees: '', mode: 'cash', referenceNo: '' });
      setAnother(false);
      setReceipts(r.receipts);
      setIdemKey(crypto.randomUUID());
      const allocated = r.receipts.reduce((sum, item) => sum + item.amount_paisa, 0);
      if (allocated !== cents) toast.warning('The receipts do not cover the full amount. Check the balance with a supervisor.');
      const refreshed = await lookupFamily(String(family.family_no)).catch(() => null);
      if (!refreshed || refreshed.error || refreshed.children[0]?.family_group_id !== family.family_group_id) {
        setChildren([]);
        setRefreshFailed(true);
      } else {
        setChildren(refreshed.children);
      }
    }),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Family payment</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSearch} className="flex flex-col gap-2 sm:flex-row sm:items-end" noValidate>
          <div className="flex-1 space-y-1">
            <Label htmlFor="family-query">Family no, parent CNIC, mobile or a child&apos;s GR number</Label>
            <Input id="family-query" readOnly={pending} {...search.register('query', { onChange: clearFamily })} />
            {search.formState.errors.query && <p className="text-sm text-destructive">{search.formState.errors.query.message}</p>}
          </div>
          <Button type="submit" variant="outline" disabled={pending}>
            Find family
          </Button>
        </form>

        {family && (
          <>
            <p className="text-sm" data-testid="family-heading">
              <span className="font-medium">Family {family.family_no}</span>
              {family.guardian_name ? ` · ${family.guardian_name}` : ''}
              {family.guardian_phone ? ` · ${family.guardian_phone}` : ''}
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Child</TableHead>
                  <TableHead>GR</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Oldest due date</TableHead>
                  <TableHead className="text-end">Owes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {children.map((c) => (
                  <TableRow key={c.enrolment_id}>
                    <TableCell>{c.student_name}</TableCell>
                    <TableCell>{c.gr_number}</TableCell>
                    <TableCell>{c.class_name}</TableCell>
                    <TableCell>{c.oldest_due_date ? formatDatePk(c.oldest_due_date) : '—'}</TableCell>
                    <TableCell className="text-end">{formatPkr(c.balance_paisa)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={4} className="font-medium">
                    Family total
                  </TableCell>
                  <TableCell className="text-end font-medium" data-testid="family-total">
                    {formatPkr(total)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>

            {total > 0 && (!receipts.length || another) && (
              <form onSubmit={onPay} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" noValidate>
                <div className="space-y-1">
                  <Label htmlFor="family-amount">Amount (Rs)</Label>
                  <Input id="family-amount" readOnly={pending} type="number" step="0.01" {...pay.register('amountRupees')} />
                  {pay.formState.errors.amountRupees && <p className="text-sm text-destructive">{pay.formState.errors.amountRupees.message}</p>}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="family-mode">Paid by</Label>
                  <select id="family-mode" disabled={pending} className={SELECT} {...pay.register('mode')}>
                    {COUNTER_PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {MODE_LABEL[m] ?? m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="family-ref">Cheque or slip no. (optional)</Label>
                  <Input id="family-ref" readOnly={pending} {...pay.register('referenceNo')} />
                </div>
                <Button type="submit" disabled={pending}>
                  Receive payment
                </Button>
              </form>
            )}
            <p className="text-xs text-muted-foreground">A payment goes to the oldest dues first, across all the children. Each child gets their own receipt.</p>
          </>
        )}

        {refreshFailed && <p role="alert">The balance could not be refreshed. Check the receipts below and find the family again.</p>}
        {receipts.length > 0 && (
          <div className="rounded-md border p-3 text-sm" data-testid="family-receipts">
            <p role="status" className="mb-1 font-medium">
              Received {formatPkr(receipts.reduce((sum, item) => sum + item.amount_paisa, 0))}
              {family && ` · ${formatPkr(total)} remaining`}
            </p>
            <p>Receipts</p>
            <ul className="space-y-0.5">
              {receipts.map((r) => (
                <li key={r.receipt_no}>
                  {r.receipt_no} · {r.student_name} · {formatPkr(r.amount_paisa)}
                  {r.is_replay ? ' (already recorded)' : ''}
                </li>
              ))}
            </ul>
            {total > 0 && !another && (
              <Button type="button" className="mt-3" variant="outline" disabled={pending} onClick={() => {
                setAnother(true);
                requestAnimationFrame(() => pay.setFocus('amountRupees'));
              }}>Take another payment</Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
