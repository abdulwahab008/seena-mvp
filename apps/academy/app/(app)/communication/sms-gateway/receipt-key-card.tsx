'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useConfirm } from '@/components/use-confirm';
import { createReceiptKey } from './actions';

// Delivery receipts: the SMS company tells us whether a message arrived. It proves it is the
// school's own company with a key made here. The key is shown once, straight after it is made.
export function ReceiptKeyCard({ address, madeAt }: { address: string; madeAt: string | null }) {
  const [pending, startTransition] = useTransition();
  const [ask, confirmDialog] = useConfirm();
  const [key, setKey] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(madeAt);

  const make = async () => {
    // Asked before the work starts, so the page is not shown as busy while the question is open.
    if (made && !(await ask({ title: 'Replace the receipt key?', description: 'The old key stops working at once. Your SMS company must be given the new one, or its delivery receipts will be refused.', confirmLabel: 'Replace key', destructive: true }))) return;
    startTransition(async () => {
      const r = await createReceiptKey();
      if (r.error !== null) return void toast.error(r.error);
      setKey(r.key);
      setMade('just now');
      toast.success('Receipt key made. Copy it now: it is not shown again.');
    });
  };

  return (
    <Card className="mt-6" data-testid="receipt-key-card">
      {confirmDialog}
      <CardHeader>
        <CardTitle className="text-base">Delivery receipts {made && <Badge variant="success">key made</Badge>}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          If your SMS company can report whether a message was delivered, give it the address and the key below. A receipt is accepted only with this key, and it
          can change the status of your school&apos;s messages only. This step is optional: messages are sent without it.
        </p>
        <div className="space-y-1">
          <p className="font-medium">Address for delivery receipts (POST)</p>
          <code className="block break-all rounded-md border bg-muted px-3 py-2 text-xs" data-testid="receipt-address">
            {address}
          </code>
        </div>
        {key ? (
          <div className="space-y-1">
            <p className="font-medium">Key (shown once)</p>
            <code className="block break-all rounded-md border bg-muted px-3 py-2 text-xs" data-testid="receipt-key">
              {key}
            </code>
            <p className="text-muted-foreground">
              The company either signs each receipt with it (header <code>x-comm-signature</code>: HMAC-SHA256 of the body, in hex) or, if it cannot sign, sends
              the key itself in the header <code>x-receipt-key</code>.
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground" data-testid="receipt-key-state">
            {made ? `A key was made on ${made}. It cannot be shown again; replace it if it is lost.` : 'No key yet. Receipts for your own SMS company are refused until one is made.'}
          </p>
        )}
        <Button type="button" variant="outline" disabled={pending} onClick={make}>
          {made ? 'Replace key' : 'Make a receipt key'}
        </Button>
      </CardContent>
    </Card>
  );
}
