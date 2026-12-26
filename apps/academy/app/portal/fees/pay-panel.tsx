'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { initiatePayment } from './actions';
import type { Checkout } from '@/lib/payments/gateways';
import { t, type Lang } from '@/lib/i18n/messages';
import { formatPkr } from '@/lib/format-money';

const LABEL: Record<string, string> = { jazzcash: 'JazzCash', easypaisa: 'EasyPaisa', onelink: '1LINK' };

export type PayPanelProps = {
  challanId: string;
  challanNo: string;
  status: string;
  balancePaisa: number;
  underReconciliation: boolean;
  gateways: string[];
  lang: Lang;
};

const pkr = (paisa: number) => formatPkr(paisa);

function submitRedirect(checkout: Extract<Checkout, { kind: 'redirect' }>) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = checkout.url;
  for (const [name, value] of Object.entries(checkout.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

export function PayPanel({ challanId, challanNo, status, balancePaisa, underReconciliation, gateways, lang }: PayPanelProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [voucher, setVoucher] = useState<string | null>(null);

  if (status === 'paid' || status === 'cancelled') return null;

  if (underReconciliation) {
    return (
      <div className="rounded-md border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid={`under-reconciliation-${challanNo}`}>
        {t(lang, 'fees.underReconciliation')}. {t(lang, 'fees.doNotPayAgain')}
        <Button size="sm" className="ms-3" disabled data-testid={`pay-disabled-${challanNo}`}>
          {t(lang, 'fees.payOnline')}
        </Button>
      </div>
    );
  }

  if (balancePaisa <= 0) return null;

  if (gateways.length === 0) {
    return (
      <a className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-accent" href={`/api/challans/${challanId}/pdf`} data-testid={`challan-pdf-${challanNo}`}>
        {t(lang, 'fees.downloadChallan')}
      </a>
    );
  }

  const pay = (gateway: string) =>
    startTransition(async () => {
      setError(null);
      const result = await initiatePayment({ challanId, gateway: gateway as 'jazzcash' | 'easypaisa' | 'onelink' });
      if (result.error !== null) {
        setError(result.error);
        return;
      }
      if (result.checkout.kind === 'voucher') setVoucher(result.checkout.reference);
      else submitRedirect(result.checkout);
    });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {gateways.map((g) => (
          <Button key={g} size="sm" disabled={pending} onClick={() => pay(g)} data-testid={`pay-${g}-${challanNo}`}>
            {t(lang, 'fees.payWith', { amount: pkr(balancePaisa), gateway: LABEL[g] ?? g })}
          </Button>
        ))}
        <a className="text-sm underline-offset-2 hover:underline" href={`/api/challans/${challanId}/pdf`}>
          {t(lang, 'fees.orDownload')}
        </a>
      </div>
      {voucher && (
        <p className="text-sm" data-testid={`voucher-${challanNo}`}>
          {t(lang, 'fees.voucherHint', { reference: voucher })}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
