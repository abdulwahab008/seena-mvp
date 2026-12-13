import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { allRows, allRowsFor } from '@/lib/supabase/all-rows';
import { libraryViewer } from '@/lib/library-session';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CancelReservationButton, ReserveForBorrower } from './reservation-forms';
import { formatDateTimePk } from '@/lib/dates';

export const metadata = { title: 'Reservations' };

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function LibraryReservationsPage() {
  const { supabase, isStaff } = await libraryViewer();

  const [{ data: reservations }, { data: queue }] = await Promise.all([
    allRows((from, to) =>
      supabase
        .from('library_reservation')
        .select('id, borrower_id, status, queued_at, hold_expires_at, title:title_id(title), copy:held_copy_id(accession_no)')
        .in('status', ['waiting', 'held'])
        .order('queued_at')
        .order('id')
        .range(from, to),
    ),
    allRows((from, to) => supabase.from('v_library_queue').select('id, queue_position').order('id').range(from, to)),
  ]);
  const position = new Map((queue ?? []).map((q) => [q.id!, q.queue_position]));
  const ids = [...new Set((reservations ?? []).map((r) => r.borrower_id))];
  const [{ data: students }, { data: staff }] = await Promise.all([
    isStaff ? allRowsFor(ids, (batch, from, to) => supabase.from('student').select('id, name_en').in('id', batch).order('id').range(from, to)) : Promise.resolve({ data: [] as { id: string; name_en: string }[] }),
    isStaff
      ? allRowsFor(ids, (batch, from, to) => supabase.from('app_user').select('user_id, full_name').in('user_id', batch).order('user_id').range(from, to))
      : Promise.resolve({ data: [] as { user_id: string; full_name: string }[] }),
  ]);
  const names = new Map<string, string>([...(students ?? []).map((s) => [s.id, s.name_en] as const), ...(staff ?? []).map((s) => [s.user_id, s.full_name] as const)]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={isStaff ? 'Reservations' : 'My reservations'}
        description="First come, first served. When a copy is returned it is held for the next reader for 48 hours; an uncollected hold lapses and passes to the next in line."
      />
      {isStaff && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Reserve for a borrower</CardTitle>
          </CardHeader>
          <CardContent>
            <ReserveForBorrower />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Waiting and held ({reservations?.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="reservation-table">
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                {isStaff && <TableHead>Borrower</TableHead>}
                <TableHead>Status</TableHead>
                <TableHead>Detail</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(reservations ?? []).map((r) => (
                <TableRow key={r.id} data-testid="reservation-row">
                  <TableCell>{one(r.title)?.title}</TableCell>
                  {isStaff && <TableCell>{names.get(r.borrower_id) ?? ''}</TableCell>}
                  <TableCell>
                    <Badge variant={r.status === 'held' ? 'success' : 'outline'}>{r.status === 'held' ? 'Held for collection' : 'Waiting'}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {r.status === 'waiting' ? `Queue position ${position.get(r.id) ?? '?'}` : `Collect ${one(r.copy)?.accession_no ?? ''} before ${formatDateTimePk(r.hold_expires_at!)}`}
                  </TableCell>
                  <TableCell>
                    <CancelReservationButton reservationId={r.id} />
                  </TableCell>
                </TableRow>
              ))}
              {(reservations ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-3 text-muted-foreground">
                    No active reservations.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
