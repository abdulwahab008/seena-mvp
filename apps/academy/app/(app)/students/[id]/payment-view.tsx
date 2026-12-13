'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { recordPayment, reversePayment } from '../actions';
import { FEE_PAYMENT_MODES } from '@/lib/validation/students';
import { COUNTER_PAYMENT_MODES } from '@/lib/validation/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { formatPkr } from '@/lib/format-money';

export type PaymentAllocationRow = { challanNo: string; feeHeadCode: string; amountPaisa: number };
export type PaymentRow = {
  id: string;
  amountPaisa: number;
  mode: string;
  valueDate: string;
  referenceNo: string | null;
  allocations: PaymentAllocationRow[];
  /** Set when the payment was taken back (audit FIN-09). */
  reversedAt?: string | null;
  reversalReason?: string | null;
};

// Owner only. One step undoes the whole payment: ledger, challans, receipt and accounts.
function ReversePaymentControl({ studentId, paymentId }: { studentId: string; paymentId: string }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid={`payment-reverse-${paymentId}`}>
        Reverse payment
      </Button>
    );
  }

  const onConfirm = () => {
    const fd = new FormData();
    fd.set('paymentId', paymentId);
    fd.set('reason', reason);
    startTransition(async () => {
      const result = await reversePayment(studentId, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Payment reversed. Its challans are unpaid again and its receipt is cancelled.');
        setOpen(false);
        setReason('');
      }
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1">
      <Input
        placeholder="Why (for example: cheque returned by the bank)"
        aria-label="Reason for reversing the payment"
        className="h-9 w-72"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        data-testid={`payment-reverse-reason-${paymentId}`}
      />
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={onConfirm} data-testid={`payment-reverse-confirm-${paymentId}`}>
        {pending ? 'Reversing…' : 'Reverse'}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}

// canAdjust mirrors the guard on fee_payment: an "adjustment" moves no money, so only the owner
// records one, and the reference must say why.
function RecordPaymentForm({ studentId, enrolmentId, canAdjust }: { studentId: string; enrolmentId: string; canAdjust: boolean }) {
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<string>('cash');
  const [referenceNo, setReferenceNo] = useState('');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();
  const modes = canAdjust ? FEE_PAYMENT_MODES : COUNTER_PAYMENT_MODES;
  const isAdjustment = mode === 'adjustment';

  const onSubmit = () => {
    if (!amount) {
      const rest = fields.take({ error: 'Enter an amount.', fieldErrors: { amountRupees: 'Enter an amount.' } });
      if (rest) toast.error(rest);
      return;
    }
    if (isAdjustment && referenceNo.trim().length < 10) {
      const rest = fields.take({ error: 'Write the reason for the adjustment in the reference (at least 10 characters).', fieldErrors: { referenceNo: 'Write the reason for the adjustment in the reference (at least 10 characters).' } });
      if (rest) toast.error(rest);
      return;
    }
    const fd = new FormData();
    fd.set('amountRupees', amount);
    fd.set('mode', mode);
    if (referenceNo) fd.set('referenceNo', referenceNo);
    startTransition(async () => {
      const result = await recordPayment(studentId, enrolmentId, { error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Payment recorded and allocated.');
        fields.reset();
        setAmount('');
        setReferenceNo('');
      }
    });
  };

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-4">
        <div className="space-y-1">
          <Label htmlFor="payment-amount">Amount (PKR)</Label>
          <Input
            id="payment-amount"
            name="amountRupees"
            type="number"
            className="w-28"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid="payment-amount-input"
          />
        </div>
        <div className="space-y-1">
          <Label>Mode</Label>
          <Select name="mode" value={mode} onValueChange={setMode}>
            <SelectTrigger aria-label="Mode" data-testid="payment-mode-trigger" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {modes.map((m) => (
                <SelectItem key={m} value={m}>
                  {m.replace(/_/g, ' ')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="payment-reference">{isAdjustment ? 'Reason' : 'Reference'}</Label>
          <Input
            id="payment-reference"
            name="referenceNo"
            className={isAdjustment ? 'w-64' : 'w-36'}
            value={referenceNo}
            onChange={(e) => setReferenceNo(e.target.value)}
            placeholder={isAdjustment ? 'Why no money was taken (10+ chars)' : 'optional'}
          />
        </div>
        <Button type="button" disabled={pending} onClick={onSubmit} data-testid="record-payment-button">
          {pending ? 'Recording…' : 'Record payment'}
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

export function PaymentView({
  studentId,
  enrolmentId,
  payments,
  canRecord,
  canAdjust,
  canReverse = false,
}: {
  studentId: string;
  enrolmentId: string;
  payments: PaymentRow[];
  canRecord: boolean;
  canAdjust: boolean;
  canReverse?: boolean;
}) {
  return (
    <div className="space-y-2">
      {payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments recorded yet.</p>
      ) : (
        payments.map((p) => {
          const allocated = p.allocations.reduce((sum, a) => sum + a.amountPaisa, 0);
          const reversed = Boolean(p.reversedAt);
          const unallocated = reversed ? 0 : p.amountPaisa - allocated;
          return (
            <div key={p.id} data-testid={`payment-row-${p.id}`} className="rounded-md border space-y-1 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className={reversed ? 'text-muted-foreground line-through' : undefined}>
                    {p.mode.replace(/_/g, ' ')} · {formatPkr(p.amountPaisa)} · {p.valueDate}
                    {p.referenceNo && ` · ${p.referenceNo}`}
                  </span>
                  {canReverse && !reversed && <ReversePaymentControl studentId={studentId} paymentId={p.id} />}
                </div>
                {reversed && (
                  <p className="text-xs text-destructive" data-testid={`payment-reversed-${p.id}`}>
                    Reversed on {p.reversedAt!.slice(0, 10)}
                    {p.reversalReason ? `: ${p.reversalReason}` : ''}. It no longer counts as money received.
                  </p>
                )}
                {p.allocations.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Applied to: {p.allocations.map((a) => `${a.challanNo} (${a.feeHeadCode} ${formatPkr(a.amountPaisa)})`).join(', ')}
                  </p>
                )}
                {unallocated > 0 && (
                  <p className="text-xs text-muted-foreground" data-testid={`payment-credit-${p.id}`}>
                    {formatPkr(unallocated)} held as advance credit, applied automatically to the next challan.
                  </p>
                )}
              </div>
          );
        })
      )}
      {canRecord && <RecordPaymentForm studentId={studentId} enrolmentId={enrolmentId} canAdjust={canAdjust} />}
    </div>
  );
}
