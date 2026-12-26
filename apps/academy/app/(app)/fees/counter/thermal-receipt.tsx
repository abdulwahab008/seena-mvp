'use client';

import { createPortal } from 'react-dom';
import { formatPkr } from '@/lib/challan/html';
import { formatDateTimePk } from '@/lib/dates';
import { Button } from '@/components/ui/button';
import type { PrintResult } from './actions';

// Use the printer's paper length. Hiding the desk with visibility keeps its
// layout in the print job and feeds several blank pages after an 80 mm slip.
const PRINT_CSS = `@media print {
  @page { margin: 3mm; }
  body:has(> .thermal-receipt) { display: block; margin: 0; padding: 0; min-height: 0; }
  body:has(> .thermal-receipt) > :not(.thermal-receipt) { display: none !important; }
  .thermal-receipt { width: 74mm; max-width: 100%; overflow-wrap: anywhere; }
}`;

export function ThermalReceipt({ receipt }: { receipt: PrintResult }) {
  return (
    <>
      <style>{PRINT_CSS}</style>
      <Button type="button" variant="outline" onClick={() => window.print()} data-testid="thermal-print-button">
        Print slip (80 mm)
      </Button>
      {typeof document !== 'undefined' && createPortal(
        <div className="thermal-receipt hidden font-mono text-[11px] leading-tight text-black print:block" data-testid="thermal-receipt">
          {receipt.isDuplicate && <p className="text-center font-bold">*** DUPLICATE ***</p>}
          <p className="text-center font-bold">FEE RECEIPT</p>
          <p className="text-center">{receipt.receiptNo}</p>
          <p className="text-center">{formatDateTimePk(new Date().toISOString())}</p>
          <hr className="my-1 border-dashed border-black" />
          <p>{receipt.studentName}</p>
          <p>GR {receipt.grNumber}</p>
          <hr className="my-1 border-dashed border-black" />
          <p className="flex justify-between font-bold">
            <span>Paid</span>
            <span>{formatPkr(receipt.amountPaisa ?? 0)}</span>
          </p>
          <p>{receipt.amountWords}</p>
          <p className="flex justify-between">
            <span>Still due</span>
            <span>{formatPkr(receipt.postPaymentOutstandingPaisa ?? 0)}</span>
          </p>
          <hr className="my-1 border-dashed border-black" />
          <p className="text-center">Thank you</p>
        </div>,
        document.body,
      )}
    </>
  );
}
