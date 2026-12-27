'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { lookupChallan, printReceipt, findReceipt, type PrintResult } from './actions';
import { COUNTER_PAYMENT_MODES } from '@/lib/validation/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { ThermalReceipt } from './thermal-receipt';
import { useConfirm } from '@/components/use-confirm';
import { formatPkr } from '@/lib/format-money';

import type { SavePayment } from './payment-desk';

type LookupState = {
  number: string;
  challanId: string;
  studentName: string;
  grNumber: string;
  netPaisa: number;
  outstandingPaisa: number;
  ownDuePaisa: number;
  arrearsDuePaisa: number;
  lateFeePaisa: number;
  status: string;
};

const AUTO_PRINT_KEY = 'academy.counter.autoPrint';

export function CounterView({ initialChallanNo = '', save }: { initialChallanNo?: string; save: SavePayment }) {
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [challanNo, setChallanNo] = useState(initialChallanNo);
  // The counter is worked from the keyboard and a barcode scanner: the scanner types the number and
  // presses Enter, Enter again collects, Enter again prints, and the box is ready for the next challan.
  const challanRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const printRef = useRef<HTMLButtonElement>(null);
  // Where the cursor should go next. It is moved after the screen has been redrawn, because the
  // amount box and the print button only exist (or are only enabled) once the step before is done.
  const wantFocus = useRef<'challan' | 'amount' | 'print' | null>(null);
  useEffect(() => {
    const want = wantFocus.current;
    if (!want) return;
    const el = want === 'challan' ? challanRef.current : want === 'amount' ? amountRef.current : printRef.current;
    if (!el || el.disabled) return;
    wantFocus.current = null;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
  });
  const [lookup, setLookup] = useState<LookupState | null>(null);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<(typeof COUNTER_PAYMENT_MODES)[number]>('cash');
  const [confirmation, setConfirmation] = useState('');
  // Each problem with a payment goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();
  const [idemKey, setIdemKey] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [printResult, setPrintResult] = useState<PrintResult | null>(null);
  const [reprintNo, setReprintNo] = useState('');
  // Audit UX-03: a desk that always hands over a slip can skip the Enter between taking the money
  // and the receipt. The choice is about the printer on this desk, so it is kept on this device, and
  // it is off until the cashier turns it on: the first copy is the original, and every press after it
  // is marked DUPLICATE, so the screen must not take that first copy without being asked to.
  const [autoPrint, setAutoPrint] = useState(false);
  const slipDue = useRef(false);
  useEffect(() => {
    try {
      setAutoPrint(window.localStorage.getItem(AUTO_PRINT_KEY) === '1');
    } catch {
      // Storage is closed (private window): the box simply starts unticked.
    }
  }, []);
  const chooseAutoPrint = (on: boolean) => {
    setAutoPrint(on);
    try {
      window.localStorage.setItem(AUTO_PRINT_KEY, on ? '1' : '0');
    } catch {
      // Kept for this visit only.
    }
  };
  // The slip is drawn from the receipt that came back, so the printer is called once it is on the page.
  useEffect(() => {
    if (!printResult || !slipDue.current) return;
    slipDue.current = false;
    window.print();
  }, [printResult]);
  const [reprintChoices, setReprintChoices] = useState<{ id: string; campusName: string }[]>([]);

  const onLookup = (number = challanNo) => {
    if (pending) return;
    if (!number) {
      toast.error('Scan or enter a challan number.');
      return;
    }
    const fd = new FormData();
    fd.set('challanNo', number);
    startTransition(async () => {
      const result = await lookupChallan({ error: null }, fd);
      if (result.error) {
        toast.error(result.error);
        setLookup(null);
        wantFocus.current = 'challan';
        return;
      }
      setConfirmation('');
      setLookup({
        number,
        challanId: result.challanId!,
        studentName: result.studentName!,
        grNumber: result.grNumber!,
        netPaisa: result.netPaisa!,
        outstandingPaisa: result.outstandingPaisa!,
        ownDuePaisa: result.ownDuePaisa ?? result.outstandingPaisa!,
        arrearsDuePaisa: result.arrearsDuePaisa ?? 0,
        lateFeePaisa: result.lateFeePaisa ?? 0,
        status: result.status!,
      });
      // AC: the amount field is pre-filled with the (outstanding) net
      // payable — the accountant can still adjust it for a partial payment.
      setAmount((result.outstandingPaisa! / 100).toString());
      fields.reset();
      // A fresh idempotency key per lookup: reused across retries of the
      // SAME collection attempt (a flaky connection resending this exact
      // click), regenerated only when starting a genuinely new one.
      setIdemKey(crypto.randomUUID());
      setReceiptId(null);
      setPrintResult(null);
      // On to the amount, selected, so Enter takes the full amount and typing replaces it.
      wantFocus.current = 'amount';
    });
  };

  // Opened from a link or a search result with the challan already named: look it up straight away.
  // The same happens when a search result is opened while this page is already on screen (the page
  // is not rebuilt then; only the named challan changes).
  useEffect(() => {
    if (initialChallanNo) {
      setChallanNo(initialChallanNo);
      onLookup(initialChallanNo);
    } else if (!window.matchMedia('(pointer: coarse)').matches) {
      // A keyboard cashier can scan immediately. Don't skip setup or open a phone keyboard.
      challanRef.current?.focus({ preventScroll: true });
    }
    // On arrival, and when the link names a different challan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialChallanNo]);

  const onCollect = async () => {
    if (!lookup || !idemKey) return;
    if (!amount || Number(amount) <= 0) {
      const rest = fields.take({ error: 'Enter an amount.', fieldErrors: { amountRupees: 'Enter an amount.' } });
      if (rest) toast.error(rest);
      return;
    }
    // More than the challan owes was taken without a word: a typed 30000 for 3000 became a silent advance.
    const extraPaisa = Math.round(Number(amount) * 100) - lookup.outstandingPaisa;
    if (
      extraPaisa > 0 &&
      !(await ask({
        title: `Collect ${formatPkr(Number(amount) * 100)}?`,
        description: `This is ${formatPkr(extraPaisa)} more than the ${formatPkr(lookup.outstandingPaisa)} due. The extra is kept as advance for this student.`,
        confirmLabel: 'Collect',
      }))
    )
      return;
    startTransition(async () => {
      const result = await save({ kind: 'bill', number: lookup.number, target: lookup.challanId, amount: Number(amount), mode, key: idemKey });
      if (!result || result.kind !== 'bill') return;
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
        return;
      }
      fields.reset();
      toast.success(result.isReplay ? 'Already collected — showing the original receipt.' : 'Payment collected.');
      setIdemKey(null);
      setConfirmation(`Received ${formatPkr(Math.round(Number(amount) * 100))} · Receipt ${result.receiptNo}`);
      setReceiptId(result.receiptId!);
      setPrintResult(null);
      // Audit BUG-17: show the challan as it stands after this payment, so it cannot be collected
      // twice by mistake.
      const lfd = new FormData();
      lfd.set('challanNo', lookup.number);
      const fresh = await lookupChallan({ error: null }, lfd).catch(() => null);
      if (fresh && !fresh.error && fresh.challanId === lookup.challanId) {
        setLookup((prev) =>
          prev
            ? {
                ...prev,
                netPaisa: fresh.netPaisa!,
                outstandingPaisa: fresh.outstandingPaisa!,
                ownDuePaisa: fresh.ownDuePaisa ?? fresh.outstandingPaisa!,
                arrearsDuePaisa: fresh.arrearsDuePaisa ?? 0,
                lateFeePaisa: fresh.lateFeePaisa ?? 0,
                status: fresh.status!,
              }
            : prev,
        );
        setAmount((fresh.outstandingPaisa! / 100).toString());
        setIdemKey(crypto.randomUUID());
      }
      else {
        setLookup(null);
        toast.warning('Payment recorded. Look up the challan again to see the balance.');
      }
      // A payment that was already taken (the same click sent twice) is only shown again: its slip
      // may have been handed over, so printing it is left to the cashier.
      if (autoPrint && !result.isReplay) onPrint(result.receiptId!, true);
      else wantFocus.current = 'print';
    });
  };

  const onPrint = (id = receiptId, withSlip = false) => {
    if (!id) return;
    const fd = new FormData();
    fd.set('receiptId', id);
    startTransition(async () => {
      const result = await printReceipt({ error: null }, fd).catch(() => null);
      if (!result) {
        toast.warning('Printing could not be confirmed. Check the printer before reprinting.');
        return;
      }
      if (result.error) {
        toast.error(result.error);
        return;
      }
      slipDue.current = withSlip;
      setPrintResult(result);
      // Back to the challan box, selected: the next scan replaces the number, and a stray Enter can't reprint.
      wantFocus.current = 'challan';
    });
  };

  const reprint = (id: string) => {
    setReprintChoices([]);
    setConfirmation('');
    setReceiptId(id);
    setPrintResult(null);
    onPrint(id);
  };

  const onFindReceipt = () => {
    startTransition(async () => {
      const result = await findReceipt(reprintNo);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.matches!.length === 1) reprint(result.matches![0]!.id);
      else setReprintChoices(result.matches!);
    });
  };

  return (
    <div className="space-y-4">
      {confirmDialog}
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <form
          className="contents"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onLookup();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="counter-challan-no">Challan number</Label>
            <Input
              id="counter-challan-no"
              ref={challanRef}
              data-testid="counter-challan-no-input"
              value={challanNo}
              disabled={pending}
              onChange={(e) => {
                setChallanNo(e.target.value);
                if (lookup?.number !== e.target.value) setLookup(null);
              }}
              autoComplete="off"
              enterKeyHint="search"
              className="w-56"
            />
          </div>
          <Button type="submit" disabled={pending} data-testid="counter-lookup-button">
            {pending ? 'Looking up…' : 'Look up'}
          </Button>
        </form>
        <form
          className="contents"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onFindReceipt();
          }}
        >
          <div className="ms-auto space-y-1">
            <Label htmlFor="counter-reprint-no">Reprint a receipt</Label>
            <Input
              id="counter-reprint-no"
              data-testid="counter-reprint-no-input"
              placeholder="RCP-00000012"
              value={reprintNo}
              onChange={(e) => setReprintNo(e.target.value)}
              className="w-44"
            />
          </div>
          <Button type="submit" variant="outline" disabled={pending} data-testid="counter-reprint-button">
            Reprint
          </Button>
        </form>
        {reprintChoices.length > 0 && (
          <div className="flex w-full flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">This receipt number is on more than one campus. Choose one:</span>
            {reprintChoices.map((c) => (
              <Button key={c.id} type="button" size="sm" variant="secondary" onClick={() => reprint(c.id)}>
                {c.campusName}
              </Button>
            ))}
          </div>
        )}
      </div>

      {lookup && (
        <Card data-testid="counter-lookup-result">
          <CardContent className="space-y-3 p-4 text-sm">
            <p className="font-medium">
              {lookup.studentName} · GR {lookup.grNumber}
            </p>
            <p className="text-muted-foreground">
              Total {formatPkr(lookup.netPaisa)} · Still due {formatPkr(lookup.outstandingPaisa)} · {lookup.status.replace('_', ' ')}
            </p>
            {/* Audit FIN-04: "Still due" is worked out today. When it is more than this challan, say why. */}
            {(lookup.arrearsDuePaisa > 0 || lookup.lateFeePaisa > 0) && (
              <p className="text-xs text-muted-foreground" data-testid="counter-due-breakdown">
                Still due is this challan {formatPkr(Math.max(lookup.outstandingPaisa - lookup.arrearsDuePaisa, 0))}
                {lookup.arrearsDuePaisa > 0 && <> + earlier dues {formatPkr(lookup.arrearsDuePaisa)}</>}
                {lookup.lateFeePaisa > 0 && <> (late fee {formatPkr(lookup.lateFeePaisa)} included)</>}
              </p>
            )}
            <FieldErrorsForm
              fields={fields}
              className="flex flex-wrap items-end gap-2"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!pending && lookup.outstandingPaisa > 0) void onCollect();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="counter-amount">Amount (PKR)</Label>
                <Input
                  id="counter-amount"
                  name="amountRupees"
                  ref={amountRef}
                  type="number"
                  data-testid="counter-amount-input"
                  className="w-28"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Paid by</Label>
                <Select name="mode" value={mode} onValueChange={value => setMode(value as (typeof COUNTER_PAYMENT_MODES)[number])}>
                  <SelectTrigger aria-label="Paid by" data-testid="counter-mode-trigger" className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNTER_PAYMENT_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m.replace(/_/g, ' ')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={pending || !idemKey || lookup.outstandingPaisa <= 0} data-testid="counter-collect-button">
                {pending ? 'Collecting…' : 'Collect payment'}
              </Button>
            </FieldErrorsForm>
            <label className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={autoPrint}
                onChange={(e) => chooseAutoPrint(e.target.checked)}
                data-testid="counter-auto-print"
              />
              Print the slip as soon as the payment is taken (on this device)
            </label>
          </CardContent>
        </Card>
      )}

      {receiptId && (
        <Card data-testid="counter-receipt-card">
          <CardContent className="space-y-2 p-4 text-sm">
            {confirmation && <p role="status" className="font-medium">{confirmation}</p>}
            <Button ref={printRef} type="button" variant="outline" disabled={pending} onClick={() => onPrint()} data-testid="counter-print-button">
              {pending ? 'Printing…' : printResult ? 'Reprint' : 'Print receipt'}
            </Button>
            {printResult && (
              <div data-testid="counter-print-result" className="space-y-1 rounded-md border p-3">
                {printResult.isDuplicate && (
                  <p className="font-semibold text-destructive" data-testid="counter-duplicate-watermark">
                    DUPLICATE
                  </p>
                )}
                <p>Receipt {printResult.receiptNo}</p>
                <p>
                  {printResult.studentName} · GR {printResult.grNumber}
                </p>
                <p>{printResult.amountWords}</p>
                <p className="text-muted-foreground">
                  Still due after this payment: {formatPkr(printResult.postPaymentOutstandingPaisa!)}
                </p>
              </div>
            )}
            {printResult && (
              <ThermalReceipt receipt={printResult} />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
