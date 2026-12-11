import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';

export const metadata = { title: 'Certificate verification activity' };

const LABEL: Record<string, string> = { transfer: 'Transfer', character: 'Character', bonafide: 'Bonafide', leaving: 'Leaving' };

export default async function VerificationActivityPage() {
  const supabase = await supabaseServer();
  const [{ data: activity }, { data: recent }] = await Promise.all([
    supabase
      .from('v_certificate_verify_activity')
      .select('campus_id, day, certificate_type, serial_bucket_start, valid_scans, cancelled_scans, distinct_addresses, total_scans')
      .order('day', { ascending: false })
      .order('total_scans', { ascending: false })
      .limit(60),
    supabase.from('certificate_verify_log').select('id, verified_at, result').order('verified_at', { ascending: false }).limit(200),
  ]);
  const counts = (recent ?? []).reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.result]: (acc[r.result] ?? 0) + 1 }), {});

  return (
    <div className="space-y-6">
      <PageHeader
        title="Certificate verification activity"
        description="Every scan of a certificate's QR code, from the public verification page. A burst of scans on one serial range, or many unknown codes, can be the first sign of forged certificates. Tokens and addresses are stored only as hashes."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Last 200 scans</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-4" data-testid="verify-counts">
          {(['valid', 'cancelled', 'not_found', 'rate_limited'] as const).map((k) => (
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
              {(activity ?? []).map((a, i) => (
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
          {(activity ?? []).length === 0 && <p className="text-muted-foreground">No certificate has been verified yet.</p>}
        </CardContent>
      </Card>
      <LatestOnlyNote shown={(recent ?? []).length} limit={200} what="scans; the counts by result above are of these" />
    </div>
  );
}
