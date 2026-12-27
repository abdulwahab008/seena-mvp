import { Card, CardContent } from '@/components/ui/card';
import { SortLink } from '@/components/ui/list-controls';
import { formatPkr } from '@/lib/format-money';
import type { Sort } from '@/lib/list-controls';

export type ChallanRow = {
  id: string;
  challanNo: string;
  billingPeriod: string;
  grossPaisa: number;
  concessionPaisa: number;
  arrearsPaisa: number;
  arrearsFrom: { sessionName: string; amountPaisa: number }[];
  netPaisa: number;
  status: string;
  dueDate: string;
  studentName: string;
  grNumber: string;
  classSection: string;
};

/** The orders the list offers (audit UX-07), and the column each one sorts by. */
export const CHALLAN_SORTS = {
  made: 'created_at',
  no: 'challan_no',
  month: 'billing_period',
  due: 'due_date',
  net: 'net_paisa',
  status: 'status',
} as const;
export type ChallanSortKey = keyof typeof CHALLAN_SORTS;
export const CHALLAN_SORT_KEYS = Object.keys(CHALLAN_SORTS) as ChallanSortKey[];
export const DEFAULT_CHALLAN_SORT: Sort<ChallanSortKey> = { key: 'made', dir: 'desc' };

const SORT_LABELS: [ChallanSortKey, string, 'asc' | 'desc'][] = [
  ['made', 'Newest', 'desc'],
  ['no', 'Challan no', 'asc'],
  ['month', 'Month', 'desc'],
  ['due', 'Due date', 'asc'],
  ['net', 'Amount', 'desc'],
  ['status', 'Status', 'asc'],
];

/** The challans of the campus's current session, a page at a time. */
export function ChallanList({
  challans,
  sort,
  sortHref,
  filtered,
}: {
  challans: ChallanRow[];
  sort: Sort<ChallanSortKey>;
  sortHref: (order: string) => string;
  filtered: boolean;
}) {
  return (
    <div className="space-y-2">
      {challans.length > 0 && (
        <div role="group" aria-label="Sort the challans" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground" data-testid="challan-sort">
          <span>Sort by</span>
          {SORT_LABELS.map(([key, label, firstDir]) => (
            <SortLink key={key} label={label} column={key} sort={sort} href={sortHref} firstDir={firstDir} />
          ))}
        </div>
      )}
      {challans.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="challan-list-empty">
          {filtered ? 'No challans match these filters.' : 'No challans generated yet.'}
        </p>
      ) : (
        challans.map((c) => (
          <Card key={c.id} data-testid={`challan-row-${c.challanNo}`}>
            <CardContent className="p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-medium">{c.studentName}</span>{' '}
                  <span className="text-muted-foreground">
                    GR {c.grNumber} · {c.classSection} · Challan {c.challanNo} · {c.billingPeriod} · Due {c.dueDate}
                  </span>
                </span>
                <span className="text-muted-foreground" data-testid={`challan-net-${c.challanNo}`}>
                  Net {formatPkr(c.netPaisa)} · {c.status.replace('_', ' ')}
                </span>
              </div>
              {c.arrearsPaisa > 0 && (
                <p className="text-xs text-muted-foreground" data-testid={`challan-arrears-${c.challanNo}`}>
                  Current {formatPkr(c.grossPaisa - c.concessionPaisa)} + Arrears {formatPkr(c.arrearsPaisa)}
                  {c.arrearsFrom.length > 0 && (
                    <span data-testid={`challan-arrears-source-${c.challanNo}`}>
                      {' '}
                      (incl. {c.arrearsFrom.map((s) => `${formatPkr(s.amountPaisa)} from ${s.sessionName}`).join(', ')})
                    </span>
                  )}
                </p>
              )}
              <a
                href={`/api/challans/${c.id}/pdf`}
                className="mt-2 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
                data-testid={`challan-pdf-${c.challanNo}`}
              >
                Download challan PDF (3 copies)
              </a>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
