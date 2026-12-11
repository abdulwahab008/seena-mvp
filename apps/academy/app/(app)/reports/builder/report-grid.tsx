'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDateTimePk } from '@/lib/dates';
import { formatInt, formatPaisa } from '@/lib/reports/pdf-layout';

export type GridColumn = { key: string; label: string; type: string };
export type GridRow = Record<string, string | number | boolean | null>;

/** What the server puts in place of a personal-data value on screen. */
const HIDDEN = '••••';

function cell(type: string, v: string | number | boolean | null): string {
  if (v === null || v === undefined) return '—';
  if (v === HIDDEN) return HIDDEN;
  if (type === 'money' && typeof v === 'number') return formatPaisa(v);
  if (type === 'int' && typeof v === 'number') return formatInt(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (type === 'timestamptz' && typeof v === 'string') return formatDateTimePk(v);
  return String(v);
}

export function ReportGrid({ columns, rows }: { columns: GridColumn[]; rows: GridRow[] }) {
  return (
    <div className="overflow-x-auto rounded-md border" data-testid="report-grid">
      <Table className="min-w-[640px]">
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key}>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i} data-testid="report-row">
              {columns.map((c) => (
                <TableCell key={c.key} className={`${c.type === 'money' || c.type === 'int' || c.type === 'numeric' ? 'text-right tabular-nums' : ''}`}>
                  {cell(c.type, r[c.key] ?? null)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
