'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatPkr as formatExactPkr } from '@/lib/format-money';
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
    lines: ChallanLine[];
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

  // Parents are shown whole rupees.
  const formatPkr = (paisa: number) => formatExactPkr(paisa, { paisa: 'never' });

  const isOverdue =
    challan.status !== 'paid' &&
    new Date(`${challan.dueDate}T23:59:59`) < new Date();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setShowSlip(true)}
        data-testid={`view-slip-${challan.challanNo}`}
      >
        {t(lang, 'fees.slip.view')}
      </Button>

      {/* Challan Slip Modal */}
      {showSlip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" data-testid="challan-slip-modal">
          <div className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border bg-card p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b pb-4">
              <div>
                <h3 className="text-lg font-bold">{t(lang, 'fees.slip.title', { no: challan.challanNo })}</h3>
                <p className="text-xs text-muted-foreground">{t(lang, 'fees.slip.billingPeriod', { period: challan.billingPeriod })}</p>
              </div>
              <Button variant="ghost" size="sm" aria-label={t(lang, 'common.close')} onClick={() => setShowSlip(false)}>
                ✕
              </Button>
            </div>

            {/* School and Bank Details */}
            <div className="mt-4 grid grid-cols-2 gap-4 rounded-lg bg-muted/40 p-4 text-xs">
              <div>
                <span className="font-semibold text-muted-foreground">{t(lang, 'fees.slip.student')}</span> {challan.studentName}
                <br />
                <span className="font-semibold text-muted-foreground">{t(lang, 'fees.slip.classSection')}</span> {challan.sectionLabel}
              </div>
              {/* Only the school's own bank details are ever shown. With none set, the slip says so:
                  it once filled the gap with a made-up bank and account number, which a parent
                  could have paid into. */}
              {challan.bankAccountNo ? (
                <div data-testid="challan-slip-bank">
                  {challan.bankName && (
                    <>
                      <span className="font-semibold text-muted-foreground">{t(lang, 'fees.slip.bank')}</span> {challan.bankName}
                      <br />
                    </>
                  )}
                  {challan.bankAccountTitle && (
                    <>
                      <span className="font-semibold text-muted-foreground">{t(lang, 'fees.slip.accountTitle')}</span> {challan.bankAccountTitle}
                      <br />
                    </>
                  )}
                  <span className="font-semibold text-muted-foreground">{t(lang, 'fees.slip.accountNo')}</span>{' '}
                  <span dir="ltr" className="font-mono font-bold">{challan.bankAccountNo}</span>
                </div>
              ) : (
                <p className="text-muted-foreground" data-testid="challan-slip-no-bank">
                  {t(lang, 'fees.slip.noBank')}
                </p>
              )}
            </div>

            {/* Dates & Net Due */}
            <div className="mt-3 flex items-center justify-between rounded-lg border border-dashed p-3 text-xs">
              <div>
                <span className="text-muted-foreground">{t(lang, 'fees.issueDate')}</span> <span dir="ltr">{challan.issueDate}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{t(lang, 'fees.dueDate')}</span>{' '}
                <span className={isOverdue ? 'font-bold text-rose-600' : 'font-semibold'}>
                  <span dir="ltr">{challan.dueDate}</span> {isOverdue && t(lang, 'fees.slip.overdueMark')}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">{t(lang, 'fees.slip.totalPayable')}</span>{' '}
                <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {formatPkr(challan.netPaisa)}
                </span>
              </div>
            </div>

            {/* Line Items */}
            <div className="mt-4">
              <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2">{t(lang, 'fees.slip.breakdown')}</h4>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-start text-muted-foreground">
                    <th scope="col" className="py-1.5 text-start">{t(lang, 'fees.slip.col.description')}</th>
                    <th scope="col" className="py-1.5 text-end">{t(lang, 'fees.slip.col.amount')}</th>
                    <th scope="col" className="py-1.5 text-end">{t(lang, 'fees.slip.col.concession')}</th>
                    <th scope="col" className="py-1.5 text-end">{t(lang, 'fees.slip.col.net')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {challan.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-1.5 font-medium">{l.headName}</td>
                      <td className="py-1.5 text-end font-mono">{formatPkr(l.amountPaisa)}</td>
                      <td className="py-1.5 text-end font-mono text-emerald-600">
                        {l.concessionPaisa > 0 ? `-${formatPkr(l.concessionPaisa)}` : '—'}
                      </td>
                      <td className="py-1.5 text-end font-mono font-semibold">{formatPkr(l.netPaisa)}</td>
                    </tr>
                  ))}
                  {challan.arrearsPaisa > 0 && (
                    <tr>
                      <td className="py-1.5 font-medium text-amber-600">{t(lang, 'fees.slip.arrears')}</td>
                      <td className="py-1.5 text-end font-mono">—</td>
                      <td className="py-1.5 text-end font-mono">—</td>
                      <td className="py-1.5 text-end font-mono font-semibold text-amber-600">
                        {formatPkr(challan.arrearsPaisa)}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 font-bold text-sm">
                    <td className="py-2">{t(lang, 'fees.slip.netTotal')}</td>
                    <td colSpan={3} className="py-2 text-end text-emerald-600">
                      {formatPkr(challan.netPaisa)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Three-part note */}
            <div className="mt-4 rounded border bg-muted/20 p-2.5 text-center text-[11px] text-muted-foreground">
              {t(lang, 'fees.slip.note')}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                {t(lang, 'fees.slip.print')}
              </Button>
              <Button size="sm" onClick={() => setShowSlip(false)} data-testid="btn-close-challan-slip">
                {t(lang, 'common.close')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
