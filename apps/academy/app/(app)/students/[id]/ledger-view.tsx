'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { postLedgerEntry, reverseLedgerEntry } from '../actions';
import { LEDGER_ENTRY_TYPES, LEDGER_DIRECTIONS, LEDGER_DESK_DEBIT_TYPES, ledgerEntryNeedsOwner } from '@/lib/validation/students';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { formatPkr } from '@/lib/format-money';

export type LedgerEntryRow = {
  id: string;
  entryType: string;
  amountPaisa: number;
  direction: string;
  valueDate: string;
  reversalOfId: string | null;
  isReversed: boolean;
};

// canPostCredit mirrors post_ledger_entry(): the accountant adds charges (a debit of type charge,
// late fee or adjustment); every entry that lowers what a family owes is the owner's, with a reason.
function PostEntryForm({ studentId, enrolmentId, canPostCredit }: { studentId: string; enrolmentId: string; canPostCredit: boolean }) {
  const [pending, startTransition] = useTransition();
  const [entryType, setEntryType] = useState<string>('charge');
  const [direction, setDirection] = useState<string>('debit');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();
  const entryTypes = canPostCredit ? LEDGER_ENTRY_TYPES : LEDGER_DESK_DEBIT_TYPES;
  const directions = canPostCredit ? LEDGER_DIRECTIONS : (['debit'] as const);
  const needsReason = ledgerEntryNeedsOwner(entryType, direction);

  const onSubmit = () => {
    if (!amount) {
      const rest = fields.take({ error: 'Enter an amount.', fieldErrors: { amountRupees: 'Enter an amount.' } });
      if (rest) toast.error(rest);
      return;
    }
    if (needsReason && reason.trim().length < 15) {
      const rest = fields.take({ error: 'Write the reason for this entry (at least 15 characters).', fieldErrors: { reason: 'Write the reason for this entry (at least 15 characters).' } });
      if (rest) toast.error(rest);
      return;
    }
    const fd = new FormData();
    fd.set('entryType', entryType);
    fd.set('direction', direction);
    fd.set('amountRupees', amount);
    if (reason.trim()) fd.set('reason', reason.trim());
    startTransition(async () => {
      const result = await postLedgerEntry(studentId, enrolmentId, { error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Entry posted.');
        fields.reset();
        setAmount('');
        setReason('');
      }
    });
  };

  return (
    <FieldErrorsScope fields={fields}>
      <div className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-4">
        <div className="space-y-1">
          <Label htmlFor="ledger-entry-type">Entry type</Label>
          <Select name="entryType" value={entryType} onValueChange={setEntryType}>
            <SelectTrigger id="ledger-entry-type" data-testid="ledger-entry-type-trigger" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {entryTypes.map((t) => (
                <SelectItem key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>Direction</Label>
          <Select name="direction" value={direction} onValueChange={setDirection}>
            <SelectTrigger aria-label="Direction" data-testid="ledger-direction-trigger" className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {directions.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ledger-amount">Amount (PKR)</Label>
          <Input id="ledger-amount" name="amountRupees" type="number" className="w-28" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        {needsReason && (
          <div className="space-y-1">
            <Label htmlFor="ledger-reason">Reason</Label>
            <Input
              id="ledger-reason"
              name="reason"
              className="w-64"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why this entry (15+ chars)"
              data-testid="ledger-reason-input"
            />
          </div>
        )}
        <Button type="button" disabled={pending} onClick={onSubmit}>
          {pending ? 'Posting…' : 'Post entry'}
        </Button>
      </div>
    </FieldErrorsScope>
  );
}

function ReverseControl({ studentId, ledgerId }: { studentId: string; ledgerId: string }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        Reverse
      </Button>
    );
  }

  const onConfirm = () => {
    const fd = new FormData();
    fd.set('ledgerId', ledgerId);
    fd.set('reason', reason);
    startTransition(async () => {
      const result = await reverseLedgerEntry(studentId, { error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Entry reversed.');
        setOpen(false);
        setReason('');
      }
    });
  };

  return (
    <div className="flex items-center gap-1">
      <Input aria-label="Reason (15+ chars)" placeholder="Reason (15+ chars)" className="h-9 w-52" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={onConfirm}>
        Confirm
      </Button>
    </div>
  );
}

export function LedgerView({
  studentId,
  enrolmentId,
  balancePaisa,
  entries,
  canPost,
  canPostCredit,
  canReverse,
}: {
  studentId: string;
  enrolmentId: string;
  balancePaisa: number;
  entries: LedgerEntryRow[];
  canPost: boolean;
  canPostCredit: boolean;
  canReverse: boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium" data-testid="ledger-balance">
        Balance: {formatPkr(balancePaisa)}
      </p>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No ledger entries yet.</p>
      ) : (
        entries.map((e) => (
          <div key={e.id} data-testid={`ledger-row-${e.id}`} className="rounded-md border flex items-center justify-between p-3 text-sm">
              <span>
                {e.entryType.replace(/_/g, ' ')} · {e.direction} {formatPkr(e.amountPaisa)} · {e.valueDate}
                {e.reversalOfId && ' (reversal)'}
                {e.isReversed && ' — reversed'}
              </span>
              {canReverse && !e.reversalOfId && !e.isReversed && <ReverseControl studentId={studentId} ledgerId={e.id} />}
            </div>
        ))
      )}
      {canPost && <PostEntryForm studentId={studentId} enrolmentId={enrolmentId} canPostCredit={canPostCredit} />}
    </div>
  );
}
