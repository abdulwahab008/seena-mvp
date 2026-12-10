'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { readReleaseBoard, releaseResults, withdrawResultRelease, type ReleaseRow } from './actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useConfirm } from '@/components/use-confirm';
import { formatDateTimePk } from '@/lib/dates';

/**
 * Audit ACAD-04. Results are worked out as soon as a section's last paper is approved, and staff
 * see them at once. Parents and students see nothing of a term (marks, positions, report cards,
 * result SMS) until the section is released here.
 */
type Props = { examTermId: string; termName: string; initialRows: ReleaseRow[] };

export function ReleaseBoard({ examTermId, termName, initialRows }: Props) {
  const [rows, setRows] = useState(initialRows);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();

  const waiting = rows.filter((r) => r.is_ready && !r.is_stale && !r.released_at);
  const released = rows.filter((r) => r.released_at);
  const withResults = rows.filter((r) => r.is_ready);

  const refresh = async () => {
    const result = await readReleaseBoard(examTermId);
    if (result.rows) setRows(result.rows);
  };

  const release = async (sectionIds: string[] | null, label: string, count: number) => {
    const ok = await ask({
      title: `Release ${termName} results for ${label}?`,
      description:
        'Parents and students will see the marks, positions and report cards in the portal straight away. Check the results and positions above first.',
      confirmLabel: count === 1 ? 'Release results' : `Release ${count} sections`,
    });
    if (!ok) return;
    setBusy(true);
    const result = await releaseResults(examTermId, sectionIds);
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(result.released === 1 ? 'Results released for 1 section.' : `Results released for ${result.released} sections.`);
    await refresh();
  };

  const withdraw = async (row: ReleaseRow) => {
    const ok = await ask({
      title: `Take back the ${termName} results of ${row.class_name} ${row.section_name}?`,
      description: 'Parents and students of this section will no longer see this term\'s results until you release them again.',
      confirmLabel: 'Take back',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const result = await withdrawResultRelease(examTermId, row.section_id);
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success('Results taken back.');
    await refresh();
  };

  return (
    <div className="space-y-3" data-testid="release-board">
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm" data-testid="release-summary">
          Released to parents: <span className="font-semibold">{released.length}</span> of {withResults.length}{' '}
          {withResults.length === 1 ? 'section' : 'sections'} with results.
        </p>
        {waiting.length > 0 && (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void release(null, waiting.length === 1 ? '1 section' : `${waiting.length} sections`, waiting.length)}
            data-testid="release-all"
          >
            {waiting.length === 1 ? 'Release the 1 section that is ready' : `Release all ${waiting.length} sections that are ready`}
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">This campus has no sections in this school year.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Section</TableHead>
              <TableHead className="text-right">Students</TableHead>
              <TableHead className="text-right">With a result</TableHead>
              <TableHead>Parents see</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.section_id} data-testid={`release-row-${r.class_name}-${r.section_name}`}>
                <TableCell className="font-medium">
                  {r.class_name} {r.section_name}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.candidates}</TableCell>
                <TableCell className="text-right tabular-nums">{r.with_result}</TableCell>
                <TableCell data-testid={`release-status-${r.section_id}`}>
                  {r.released_at ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge variant="success">Released</Badge>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTimePk(r.released_at)}
                        {r.released_by_name ? ` by ${r.released_by_name}` : ''}
                      </span>
                    </span>
                  ) : !r.is_ready ? (
                    <span className="text-xs text-muted-foreground">Nothing yet. Waiting for every paper to be approved.</span>
                  ) : r.is_stale ? (
                    <Badge variant="warning">Marks corrected. Recompute before releasing.</Badge>
                  ) : (
                    <Badge variant="outline">Not released</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {r.released_at ? (
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void withdraw(r)} data-testid={`release-withdraw-${r.section_id}`}>
                      Take back
                    </Button>
                  ) : r.is_ready && !r.is_stale ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void release([r.section_id], `${r.class_name} ${r.section_name}`, 1)}
                      data-testid={`release-one-${r.section_id}`}
                    >
                      Release
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
