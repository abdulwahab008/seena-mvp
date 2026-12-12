import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';
import { readPage } from '@/lib/supabase/read-page';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ActionButton, SpecForm } from '@/components/spec-form';
import { currentRole, pickCampus } from '@/lib/transport/rpc';
import { issuePass, returnPass } from './actions';

export const metadata = { title: 'Gate passes' };

export const dynamic = 'force-dynamic';

type Pass = {
  id: string; serial: string; purpose: string; status: string; departs_at: string; expected_back_at: string; returned_at: string | null; override_reason: string | null;
  student: { name_en: string; gr_number: string } | { name_en: string; gr_number: string }[] | null;
};
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' });
const VARIANT = { open: 'primary', overdue: 'destructive', returned: 'success', cancelled: 'outline' } as const;

const COLUMNS = 'id, serial, purpose, status, departs_at, expected_back_at, returned_at, override_reason, student:student_id(name_en, gr_number)';
/** Passes of students who are still out. */
const OUT = ['open', 'overdue'] as const;

export default async function GatePassesPage({ searchParams }: { searchParams: Promise<{ campus_id?: string; page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const [campus, role] = await Promise.all([pickCampus(supabase, sp.campus_id), currentRole(supabase)]);
  if (!campus) return <p className="text-sm text-muted-foreground">No campus is assigned to you.</p>;
  // Every student still out is listed first, so the warden can mark them back; returned and
  // cancelled passes are paged after them (audit UX-07). The latest 60 used to be read, so a pass
  // left open from weeks ago dropped out of sight.
  const [{ data: out }, { rows: closed, window }] = await Promise.all([
    allRows((from, to) => supabase.from('hostel_gate_pass').select(COLUMNS).eq('campus_id', campus.id).in('status', OUT).order('created_at', { ascending: false }).order('id').range(from, to)),
    readPage(
      (from, to) =>
        supabase
          .from('hostel_gate_pass')
          .select(COLUMNS, { count: 'exact' })
          .eq('campus_id', campus.id)
          .not('status', 'in', `(${OUT.join(',')})`)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      sp.page,
    ),
  ]);
  const passes = [...out, ...closed] as Pass[];
  const canOverride = ['owner', 'super_admin', 'principal'].includes(role);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Gate passes</h1>
        <p className="text-sm text-muted-foreground">
          Every exit is recorded against an approved pass. The collecting adult&apos;s CNIC must match a guardian; otherwise only a Principal can release the student, with a reason. Passes can&apos;t be edited.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Issue a pass</CardTitle>
        </CardHeader>
        <CardContent>
          <SpecForm
            testId="pass-form"
            submitLabel="Issue pass"
            action={issuePass}
            columns={3}
            fields={[
              { name: 'grNumber', label: 'Student GR number', type: 'student' as const, required: true },
              { name: 'purpose', label: 'Purpose', required: true },
              { name: 'destination', label: 'Destination' },
              { name: 'departsAt', label: 'Leaves at', type: 'datetime-local', required: true },
              { name: 'expectedBackAt', label: 'Due back at', type: 'datetime-local', required: true },
              { name: 'collectorName', label: 'Collected by (name)', required: true },
              { name: 'collectorCnic', label: 'Collector CNIC', required: true, placeholder: '35202-1234567-1' },
              ...(canOverride ? [{ name: 'overrideReason', label: 'Principal override reason (only if the CNIC matches no guardian)', type: 'textarea' as const }] : []),
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Passes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Table data-testid="pass-list">
            <TableHeader>
              <TableRow>
                <TableHead>Serial</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead>Due back</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {passes.map((p) => (
                <TableRow key={p.id} data-testid="pass-row">
                  <TableCell>
                    <Link className="font-medium hover:underline" href={`/hostel/gate-passes/${p.id}`}>
                      {p.serial}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {one(p.student)?.name_en} <span className="text-muted-foreground">({one(p.student)?.gr_number})</span>
                  </TableCell>
                  <TableCell>
                    {p.purpose}
                    {p.override_reason && <Badge variant="warning" className="ms-2">override</Badge>}
                  </TableCell>
                  <TableCell>{fmt(p.expected_back_at)}</TableCell>
                  <TableCell>
                    <Badge variant={VARIANT[p.status as keyof typeof VARIANT] ?? 'outline'}>{p.status}</Badge>
                  </TableCell>
                  <TableCell>{(p.status === 'open' || p.status === 'overdue') && <ActionButton label="Mark returned" testId={`return-${p.serial}`} action={returnPass} args={[p.id]} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager window={window} hrefFor={(page) => listHref('/hostel/gate-passes', sp, { page: page > 1 ? String(page) : undefined })} what="returned and cancelled passes" />
        </CardContent>
      </Card>
    </div>
  );
}
