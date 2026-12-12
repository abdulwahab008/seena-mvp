import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Certificate verification activity' };

const LABEL: Record<string, string> = { transfer: 'Transfer', character: 'Character', bonafide: 'Bonafide', leaving: 'Leaving' };

const RESULTS = ['valid', 'cancelled', 'not_found', 'rate_limited'] as const;

export default async function VerificationActivityPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  // Scans of the last 30 days, counted by result in the database.
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ rows: activity, window }, ...resultCounts] = await Promise.all([
    readPage(
      (from, to) =>
        supabase
          .from('v_certificate_verify_activity')
          .select('campus_id, day, certificate_type, serial_bucket_start, valid_scans, cancelled_scans, distinct_addresses, total_scans', { count: 'exact' })
          .order('day', { ascending: false })
          .order('total_scans', { ascending: false })
          .order('campus_id')
          .order('certificate_type')
          .order('serial_bucket_start')
          .range(from, to),
      sp.page,
    ),
    ...RESULTS.map((r) => supabase.from('certificate_verify_log').select('id', { count: 'exact', head: true }).eq('result', r).gte('verified_at', since)),
  ]);
  const counts: Record<string, number> = Object.fromEntries(RESULTS.map((r, i) => [r, resultCounts[i]?.count ?? 0]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Certificate verification activity"
        description="Every scan of a certificate's QR code, from the public verification page. A burst of scans on one serial range, or many unknown codes, can be the first sign of forged certificates. Tokens and addresses are stored only as hashes."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Scans in the last 30 days</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-4" data-testid="verify-counts">
          {RESULTS.map((k) => (
            <div key={k}>
              <p className="text-muted-foreground">{k.replace('_', ' ')}</p>
              <p className="text-lg font-semibold" data-testid={`verify-count-${k}`}>
                {counts[k] ?? 0}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">By day and serial range</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto text-sm">
          <Table data-testid="verify-activity">
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Serials</TableHead>
                <TableHead className="text-right">Valid</TableHead>
                <TableHead className="text-right">Cancelled</TableHead>
                <TableHead className="text-right">Addresses</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {activity.map((a, i) => (
                <TableRow key={i}>
                  <TableCell>{a.day}</TableCell>
                  <TableCell>{LABEL[a.certificate_type ?? ''] ?? a.certificate_type}</TableCell>
                  <TableCell>
                    {a.serial_bucket_start}–{(a.serial_bucket_start ?? 0) + 49}
                  </TableCell>
                  <TableCell className="text-right">{a.valid_scans}</TableCell>
                  <TableCell className="text-right">{a.cancelled_scans}</TableCell>
                  <TableCell className="text-right">{a.distinct_addresses}</TableCell>
                  <TableCell className="text-right font-medium">{a.total_scans}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {activity.length === 0 && <p className="text-muted-foreground">No certificate has been verified yet.</p>}
          <div className="mt-3">
            <Pager window={window} what="day and serial ranges" hrefFor={(p) => listHref('/certificates/verification', sp, { page: p > 1 ? String(p) : undefined })} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
