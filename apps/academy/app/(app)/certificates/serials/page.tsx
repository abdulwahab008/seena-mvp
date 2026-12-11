import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { frameRole } from '@/lib/frame';

export const metadata = { title: 'Certificate serial register' };

// Matches serial_counter_read in
// 20260731870000_certificate_serial_allocation.sql; the database is what
// actually enforces it, and a Principal only ever sees their own campuses.
const REGISTER_ROLES = ['super_admin', 'owner', 'principal'];

const TYPE_LABELS: Record<string, string> = {
  transfer: 'Transfer Certificate',
  character: 'Character Certificate',
  bonafide: 'Bonafide Certificate',
};

type SerialSeries = {
  campus_id: string;
  campus_code: string;
  campus_name: string;
  certificate_type: string;
  session_id: string;
  session_name: string;
  academic_year: number;
  prefix_pattern: string;
  current_value: number;
  last_serial: string | null;
  next_serial: string;
  last_allocated_at: string | null;
};

export default async function CertificateSerialsPage() {
  const supabase = await supabaseServer();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role ?? 'none';
  const canView = REGISTER_ROLES.includes(role);

  let series: SerialSeries[] = [];
  if (canView) {
    const { data } = await supabase
      .from('v_certificate_serial_register')
      .select(
        'campus_id, campus_code, campus_name, certificate_type, session_id, session_name, academic_year, prefix_pattern, current_value, last_serial, next_serial, last_allocated_at',
      )
      .order('campus_code')
      .order('academic_year', { ascending: false })
      .order('certificate_type');
    series = (data ?? []) as SerialSeries[];
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Certificate serial register</h1>
        <p className="text-sm text-muted-foreground">
          One unbroken run of numbers per campus, certificate type and academic year. Counters are advanced only
          by issuing a certificate; nobody, including a Super Admin, can edit one by hand.
        </p>
      </div>

      {!canView ? (
        <p className="text-sm text-muted-foreground" data-testid="cert-serial-forbidden">
          Only an Owner, Super Admin or Principal can view the certificate serial register.
        </p>
      ) : series.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="cert-serial-empty">
          No certificate has been issued yet. A series is created by the first certificate of its type and year.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campus</TableHead>
                <TableHead>Certificate</TableHead>
                <TableHead>Academic year</TableHead>
                <TableHead>Format</TableHead>
                <TableHead className="text-right">Issued</TableHead>
                <TableHead>Last serial</TableHead>
                <TableHead>Next serial</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {series.map((s) => (
                <TableRow
                  key={`${s.campus_id}-${s.certificate_type}-${s.session_id}`}
                  className="last:border-0"
                  data-testid={`cert-serial-row-${s.campus_code}-${s.certificate_type}`}>
                  <TableCell>
                    <span className="font-medium">{s.campus_code}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{s.campus_name}</span>
                  </TableCell>
                  <TableCell>{TYPE_LABELS[s.certificate_type] ?? s.certificate_type}</TableCell>
                  <TableCell>
                    {s.academic_year}
                    <span className="ml-2 text-xs text-muted-foreground">{s.session_name}</span>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{s.prefix_pattern}</TableCell>
                  <TableCell className="text-right tabular-nums" data-testid={`cert-serial-count-${s.campus_code}-${s.certificate_type}`}>
                    {s.current_value}
                  </TableCell>
                  <TableCell className="font-mono" data-testid={`cert-serial-last-${s.campus_code}-${s.certificate_type}`}>
                    {s.last_serial ?? '—'}
                  </TableCell>
                  <TableCell className="font-mono" data-testid={`cert-serial-next-${s.campus_code}-${s.certificate_type}`}>
                    {s.next_serial}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
