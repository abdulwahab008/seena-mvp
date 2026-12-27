'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { createPortal } from 'react-dom';
import { formatPkr } from '@/lib/format-money';
import { t, type Lang } from '@/lib/i18n/messages';

type ChallanLine = {
  id: string;
  headName: string;
  lineType: string;
  amountPaisa: number;
  concessionPaisa: number;
  netPaisa: number;
};

type ChallanModalProps = {
  challan: {
    id: string;
    challanNo: string;
    billingPeriod: string;
    issueDate: string;
    dueDate: string;
    netPaisa: number;
    grossPaisa: number;
    concessionPaisa: number;
    arrearsPaisa: number;
    status: string;
    paid: number;
    payNow?: number;
    pending: boolean;
    receipts: string[];
    gateway: boolean;
    lines: ChallanLine[];
    schoolName?: string;
    studentName: string;
    sectionLabel: string;
    grNumber?: string;
    bankName?: string;
    bankAccountTitle?: string;
    bankAccountNo?: string;
  };
  lang: Lang;
};

export function ChallanActionsClient({ challan, lang }: ChallanModalProps) {
  const [showSlip, setShowSlip] = useState(false);
  const slipButton = useRef<HTMLButtonElement>(null);

  const settled = challan.status === 'paid';
  const cancelled = challan.status === 'cancelled';
  const canPay = !settled && !cancelled && !challan.pending && (challan.payNow ?? 0) > 0;
  const title = `slip-${challan.id}`;
  const close = (event: React.MouseEvent<HTMLButtonElement>) => event.currentTarget.closest('dialog')?.close();

  return (
    <div className="flex flex-wrap items-center gap-2">
      {settled && (
        <a
          className="inline-flex min-h-11 items-center rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
          href={`/api/challans/${challan.id}/pdf`}
          data-testid={`paid-copy-${challan.challanNo}`}
        >
          {t(lang, 'fees.paidCopy')}
        </a>
      )}
      <Button
        variant="outline"
        size="sm"
        ref={slipButton}
        onClick={() => setShowSlip(true)}
        data-testid={`view-slip-${challan.challanNo}`}
        aria-haspopup="dialog"
      >
        {t(lang, settled ? 'fees.viewPaid' : 'fees.slip.view')}
      </Button>
      {showSlip &&
        createPortal(
          <dialog
            aria-labelledby={title}
            data-testid="challan-slip-modal"
            ref={(el) => {
              if (el && !el.open) el.showModal();
            }}
            onClose={() => {
              setShowSlip(false);
              // A touch in WebKit can open the dialog without focusing its trigger.
              slipButton.current?.focus({ preventScroll: true });
            }}
            dir={lang === 'ur' ? 'rtl' : 'ltr'}
            className="portal-slip m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border bg-card p-4 text-foreground shadow-xl backdrop:bg-black/60 sm:p-6"
          >
            <div className="flex items-start justify-between gap-2 border-b pb-3">
              <div>
                {challan.schoolName && <p className="text-sm font-medium">{challan.schoolName}</p>}
                <h3 id={title} className="break-words text-lg font-bold">
                  {t(lang, 'fees.slip.title', { no: challan.challanNo })}
                </h3>
                <p className="text-xs text-muted-foreground">{t(lang, 'fees.slip.billingPeriod', { period: challan.billingPeriod })}</p>
              </div>
              <Button className="print:hidden" variant="ghost" aria-label={t(lang, 'common.close')} onClick={close}>
                ✕
              </Button>
            </div>
            <div className="my-4 space-y-2 rounded-lg border p-3 text-sm" data-testid="slip-summary">
              <div className="flex flex-wrap justify-between gap-1 font-bold">
                {settled ? (
                  <span className="text-success">{t(lang, 'fees.paid')}</span>
                ) : cancelled ? (
                  t(lang, 'fees.cancelled')
                ) : challan.pending ? (
                  t(lang, 'fees.underReconciliation')
                ) : challan.payNow == null ? (
                  t(lang, 'fees.unavailable')
                ) : (
                  t(lang, 'fees.payNow')
                )}
                {!challan.pending && !cancelled && challan.payNow != null && (
                  <span>
                    {settled && <span className="me-2 text-sm font-normal">{t(lang, 'fees.totalDue')}</span>}
                    <bdi className="text-base" data-testid="slip-due">
                      {formatPkr(challan.payNow)}
                    </bdi>
                  </span>
                )}
              </div>
              {challan.pending && <p>{t(lang, 'fees.doNotPayAgain')}</p>}
              {challan.paid > 0 && (
                <p>
                  {t(lang, 'fees.applied')} <bdi>{formatPkr(challan.paid)}</bdi>
                </p>
              )}
              {!!challan.receipts.length && (
                <p className="flex flex-wrap gap-x-2">
                  {t(lang, 'fees.receipt')}
                  {challan.receipts.map((receipt) => (
                    <bdi key={receipt} className="break-all">
                      {receipt}
                    </bdi>
                  ))}
                </p>
              )}
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p>
                  {t(lang, 'fees.slip.student')} {challan.studentName}
                </p>
                <p>
                  {t(lang, 'fees.slip.classSection')} {challan.sectionLabel}
                </p>
                <p>
                  {t(lang, 'fees.issueDate')} <bdi>{challan.issueDate}</bdi>
                </p>
                <p>
                  {t(lang, 'fees.dueDate')} <bdi>{challan.dueDate}</bdi>
                </p>
              </div>
              {canPay &&
                (challan.bankAccountNo ? (
                  <div data-testid="challan-slip-bank" className="break-words">
                    {challan.bankName && (
                      <p>
                        {t(lang, 'fees.slip.bank')} {challan.bankName}
                      </p>
                    )}
                    {challan.bankAccountTitle && (
                      <p>
                        {t(lang, 'fees.slip.accountTitle')} {challan.bankAccountTitle}
                      </p>
                    )}
                    <p>
                      {t(lang, 'fees.slip.accountNo')} <bdi className="break-all font-mono">{challan.bankAccountNo}</bdi>
                    </p>
                  </div>
                ) : (
                  <p data-testid="challan-slip-no-bank">{t(lang, challan.gateway ? 'fees.onlineHint' : 'fees.slip.noBank')}</p>
                ))}
            </div>
            <h4 className="mb-2 mt-5 text-sm font-semibold">{t(lang, 'fees.slip.breakdown')}</h4>
            <ul className="divide-y text-sm">
              {challan.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="min-w-0 break-words">{l.headName}</span>
                  <span className="text-end">
                    <bdi>{formatPkr(l.netPaisa)}</bdi>
                    {l.concessionPaisa > 0 && (
                      <small className="block">
                        {t(lang, 'fees.concession')} <bdi>{formatPkr(l.concessionPaisa)}</bdi>
                      </small>
                    )}
                  </span>
                </li>
              ))}
              {challan.arrearsPaisa > 0 && (
                <li className="flex flex-wrap justify-between gap-2 py-2">
                  {t(lang, 'fees.slip.arrears')} <bdi>{formatPkr(challan.arrearsPaisa)}</bdi>
                </li>
              )}
            </ul>
            <div className="flex flex-wrap justify-between gap-2 border-t py-2 text-sm font-semibold">
              {t(lang, 'fees.slip.netTotal')} <bdi>{formatPkr(challan.netPaisa)}</bdi>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2 print:hidden">
              <Button variant="outline" onClick={() => window.print()}>
                {t(lang, 'fees.slip.print')}
              </Button>
              <Button onClick={close} data-testid="btn-close-challan-slip">
                {t(lang, 'common.close')}
              </Button>
            </div>
          </dialog>,
          document.body,
        )}
    </div>
  );
}
