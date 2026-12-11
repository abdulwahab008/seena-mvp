'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import { formatDatePk, todayPk } from '@/lib/dates';
import { toCsv } from '@/lib/csv';
import { loadCoverHistory, type HistoryRow } from './actions';

/** Who covered what between two dates, and how many covers each teacher took, so they can be shared fairly. */
export function CoverHistory({ campusId }: { campusId: string }) {
  const [from, setFrom] = useState(() => `${todayPk().slice(0, 8)}01`);
  const [to, setTo] = useState(todayPk);
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const r = await loadCoverHistory(campusId, from, to);
      if (r.error) toast.error(r.error);
      setRows(r.rows);
    });
  }, [campusId, from, to]);

  const counts = new Map<string, number>();
  for (const r of rows ?? []) if (r.cover) counts.set(r.cover, (counts.get(r.cover) ?? 0) + 1);
  const ranking = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const download = () => {
    const csv = toCsv(
      ['Date', 'Period', 'Class', 'Subject', 'Away', 'Covered by', 'Status'],
      (rows ?? []).map((r) => [r.date, r.periodNo, r.className, r.subject, r.absent, r.cover, r.status]),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `covers-${from}-to-${to}.csv` }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card data-testid="cover-history">
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <h2 className="mr-auto text-lg font-semibold">Cover history</h2>
          <div className="space-y-1">
            <Label htmlFor="history-from">From</Label>
            <DatePicker id="history-from" value={from} onChange={setFrom} data-testid="history-from" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="history-to">To</Label>
            <DatePicker id="history-to" value={to} onChange={setTo} />
          </div>
          <Button variant="outline" onClick={download} disabled={!rows?.length} data-testid="history-csv">
            Download CSV
          </Button>
          <Button variant="outline" onClick={() => window.print()} disabled={!rows?.length}>
            Print
          </Button>
        </div>
        <p className="hidden text-sm print:block">
          Covers from {formatDatePk(from)} to {formatDatePk(to)}
        </p>

        {rows === null || pending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No covers in these dates.</p>
        ) : (
          <>
            <div>
              <h3 className="mb-2 text-sm font-medium">Covers per teacher</h3>
              <ul className="flex flex-wrap gap-2" data-testid="cover-ranking">
                {ranking.map(([name, n]) => (
                  <li key={name} className="rounded-full border px-3 py-1 text-sm">
                    {name} <span className="tabular-nums text-muted-foreground">· {n}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="overflow-x-auto rounded-md border">
              <Table data-testid="history-table">
                <TableHeader>
                  <TableRow>
                    {['Date', 'Period', 'Class', 'Subject', 'Away', 'Covered by', 'Status'].map((h) => (
                      <TableHead key={h}>
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell className="whitespace-nowrap">{formatDatePk(r.date)}</TableCell>
                      <TableCell className="tabular-nums">{r.periodNo}</TableCell>
                      <TableCell>{r.className}</TableCell>
                      <TableCell>{r.subject}</TableCell>
                      <TableCell>{r.absent}</TableCell>
                      <TableCell>{r.cover}</TableCell>
                      <TableCell>{r.status}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
