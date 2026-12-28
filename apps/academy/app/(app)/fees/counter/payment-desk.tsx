'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/challan/html';
import { COUNTER_PAYMENT_MODES } from '@/lib/validation/common';
import { checkPayment, collectCashPayment } from './actions';
import { collectFamilyPayment } from './family-actions';
import { CounterView } from './counter-view';
import { FamilyCounterView } from './family-view';

const attemptSchema = z.object({
  kind: z.enum(['bill', 'family']),
  target: z.string().uuid(),
  number: z.string().min(1).max(40),
  amount: z.number().positive(),
  mode: z.enum(COUNTER_PAYMENT_MODES),
  reference: z.string().max(100).optional(),
  key: z.string().uuid(),
});
type Attempt = z.infer<typeof attemptSchema>;
type Receipts = NonNullable<Awaited<ReturnType<typeof checkPayment>>>;

// Both recovery and the first click must send exactly the same request.
async function send(a: Attempt) {
  if (a.kind === 'family') {
    const result = await collectFamilyPayment({
      familyGroupId: a.target,
      amountRupees: a.amount,
      mode: a.mode,
      referenceNo: a.reference,
      clientIdempotencyKey: a.key,
    });
    return { kind: a.kind, ...result };
  }
  const fd = new FormData();
  fd.set('challanId', a.target);
  fd.set('amountRupees', String(a.amount));
  fd.set('mode', a.mode);
  fd.set('clientIdempotencyKey', a.key);
  return { kind: a.kind, ...(await collectCashPayment({ error: null }, fd)) };
}

export type SavePayment = (a: Attempt) => Promise<Awaited<ReturnType<typeof send>> | null>;

export function PaymentDesk({
  scope,
  initialChallanNo,
}: {
  scope: string;
  initialChallanNo: string;
}) {
  const router = useRouter();
  const storageKey = 'classora.pendingPayment:' + scope;
  const [recovery, setRecovery] = useState<Attempt | null>(null);
  const [receipts, setReceipts] = useState<Receipts | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const alert = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) setRecovery(attemptSchema.parse(JSON.parse(raw)));
    } catch {
      setProblem(
        'Cannot read payment recovery data. Check the last receipt with a supervisor before using this counter.',
      );
    }
  }, [storageKey]);

  useEffect(() => {
    if (recovery || problem) alert.current?.focus();
  }, [recovery, problem]);

  // Write before sending. An interrupted tab can be refreshed without creating
  // a second key. Never save a family search, student name or phone number.
  const save: SavePayment = async (a) => {
    if (saving.current || recovery) return null;
    if (!attemptSchema.safeParse(a).success) {
      toast.error('Check the payment details and enter a positive amount.');
      return null;
    }
    try {
      const previous = sessionStorage.getItem(storageKey);
      if (previous) {
        setRecovery(attemptSchema.parse(JSON.parse(previous)));
        return null;
      }
      sessionStorage.setItem(storageKey, JSON.stringify(a));
    } catch {
      setProblem(
        'Payment was not sent. Enable browser storage and reload this page to use payment recovery.',
      );
      return null;
    }
    saving.current = true;
    try {
      const result = await send(a);
      if (!result.uncertain) {
        sessionStorage.removeItem(storageKey);
        return result;
      }
    } catch {
      // A lost reply is not a rejection. Keep the original attempt for a read-only check.
    } finally {
      saving.current = false;
    }
    setRecovery(a);
    return null;
  };

  const confirm = async (a: Attempt, retry: boolean) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem('');
    setReceipts(null);
    try {
      // No automatic resubmission, even after a reload or an empty lookup.
      if (retry && receipts?.length === 0) {
        const result = await send(a);
        if (result.error && !result.uncertain) {
          sessionStorage.removeItem(storageKey);
          setRecovery(null);
          toast.error(result.error);
          return;
        }
      }
      const found = await checkPayment(a.key, a.kind === 'family');
      if (!found) throw new Error('No status');
      setReceipts(found);
      if (found.length) router.refresh();
    } catch {
      setProblem('Could not verify the receipt. Reconnect and check again.');
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };

  if (!recovery && !problem) {
    return (
      <>
        <CounterView initialChallanNo={initialChallanNo} save={save} />
        <FamilyCounterView save={save} />
      </>
    );
  }

  const found = receipts && receipts.length > 0;
  const matched =
    found &&
    recovery &&
    !receipts.some((r) => r.voided) &&
    receipts.reduce((sum, r) => sum + r.amount, 0) === Math.round(recovery.amount * 100);
  return (
    <div
      ref={alert}
      tabIndex={-1}
      role="alert"
      data-testid="payment-recovery"
      className="rounded-lg border bg-card p-5 space-y-3"
    >
      {recovery && (
        <>
          <h2 className="text-lg font-semibold">
            {matched
              ? 'Payment recorded'
              : found
                ? 'Check with a supervisor'
                : 'Payment status unknown'}
          </h2>
          <p>
            {recovery.kind === 'family' ? 'Family' : 'Challan'} {recovery.number} ·{' '}
            {formatPkr(Math.round(recovery.amount * 100))} · {recovery.mode.replace('_', ' ')}
          </p>
          {found ? (
            <>
              <ul>
                {receipts.map((r) => (
                  <li key={r.number}>
                    Receipt {r.number} · {formatPkr(r.amount)}
                    {r.voided && ' · Reversed'}
                  </li>
                ))}
              </ul>
              <p>
                {matched
                  ? 'Do not collect again. You can reprint using the receipt number.'
                  : 'These receipts do not match the amount or have been reversed. Reconcile them before continuing.'}
              </p>
              <Button
                onClick={() => {
                  sessionStorage.removeItem(storageKey);
                  setRecovery(null);
                  setReceipts(null);
                  setProblem('');
                }}
              >
                Return to counter
              </Button>
            </>
          ) : (
            <>
              <p>
                {receipts
                  ? 'No receipt found yet. If you took the money, retry this same payment. It cannot record the same payment twice.'
                  : 'The counter did not receive confirmation. Check the receipt before taking any more money.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => void confirm(recovery, false)}>
                  {busy ? 'Checking…' : 'Check payment status'}
                </Button>
                {receipts && (
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => void confirm(recovery, true)}
                  >
                    Retry same payment
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {problem && <p className="text-destructive">{problem}</p>}
    </div>
  );
}
