import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor, isHrWriter, todayKarachi } from '@/lib/hr/current-role';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { cn } from '@/lib/utils';
import { AttendanceRuleForm, ClockOffsetForm, MapCodeForm, RegisterDeviceForm } from './biometric-forms';
import { formatDatePk, formatDateTimePk } from '@/lib/dates';

export const metadata = { title: 'Biometric attendance' };

export const dynamic = 'force-dynamic';

function daysAgo(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

export default async function BiometricPage({ searchParams }: { searchParams: Promise<{ campus?: string }> }) {
  const sp = await searchParams;
  const actor = await getCurrentActor();
  const canWrite = isHrWriter(actor?.role);
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, name').eq('status', 'active').order('name');
  const campus = (campuses ?? []).find((c) => c.id === sp.campus) ?? (campuses ?? [])[0];
  if (!campus) return <p className="text-sm text-muted-foreground">No campus is available to your account.</p>;

  const today = todayKarachi();
  const [{ data: devices }, { data: rule }, { data: staff }, exceptions, unmatched, { data: maps }] = await Promise.all([
    supabase.from('biometric_device').select('id, device_serial, label, clock_offset_seconds, last_seen_at, is_active').eq('campus_id', campus.id).order('device_serial'),
    supabase.from('campus_staff_attendance_rule').select('start_time, late_grace_minutes').eq('campus_id', campus.id).maybeSingle(),
    supabase.from('staff').select('id, full_name, employee_code').eq('campus_id', campus.id).neq('employment_status', 'exited').order('full_name'),
    supabase.rpc('list_biometric_exceptions', { p_campus_id: campus.id, p_from: daysAgo(today, 14), p_to: today }),
    supabase.rpc('list_unmatched_biometric_punches', { p_campus_id: campus.id }),
    supabase.from('staff_device_map').select('staff_id, device_id, staff_device_code'),
  ]);
  const deviceList = (devices ?? []).map((d) => ({ id: d.id, serial: d.device_serial }));
  const staffOptions = (staff ?? []).map((s) => ({ id: s.id, name: `${s.full_name} (${s.employee_code})` }));
  const staffName = new Map((staff ?? []).map((s) => [s.id, s.full_name]));

  const deviceIds = new Set(deviceList.map((d) => d.id));
  const campusMaps = (maps ?? []).filter((m) => deviceIds.has(m.device_id));
  const serialOf = new Map(deviceList.map((d) => [d.id, d.serial]));
  const exceptionRows = exceptions.data ?? [];
  const unmatchedRows = unmatched.data ?? [];
  const startTime = (rule?.start_time ?? '08:00:00').slice(0, 5);
  const grace = rule?.late_grace_minutes ?? 10;

  return (
    <>
      <PageHeader
        title="Biometric attendance"
        description="Fingerprint machines record when staff arrive and leave, and each scan becomes that day's attendance. Set it up once below, then check the problems list."
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Machines" value={String(deviceList.length)} hint={deviceList.length === 0 ? 'None added yet' : 'Sending to this campus'} />
        <Stat label="Staff matched" value={`${new Set(campusMaps.map((m) => m.staff_id)).size} of ${(staff ?? []).length}`} hint="Have a number on a machine" />
        <Stat label="Problems, last 14 days" value={String(exceptionRows.length + unmatchedRows.length)} hint="Missing scans and unknown numbers" tone={exceptionRows.length + unmatchedRows.length > 0 ? 'warning' : undefined} />
      </div>

      <div className="space-y-6">
        <section className="rounded-lg border bg-card">
          <h2 className="border-b px-5 py-3 font-semibold">Problems to review</h2>
          {exceptionRows.length === 0 ? (
            <p className="px-5 py-6 text-center text-sm text-muted-foreground" data-testid="exception-list">
              Nothing to review in the last 14 days.
            </p>
          ) : (
            <table className="w-full text-sm" data-testid="exception-list">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-5 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Staff</th>
                  <th scope="col" className="px-3 py-2 font-medium">Arrival</th>
                  <th scope="col" className="px-5 py-2 font-medium">Problem</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {exceptionRows.map((x) => (
                  <tr key={`${x.staff_id}-${x.att_date}`} data-testid="exception-row">
                    <td className="px-5 py-2.5 tabular-nums">{formatDatePk(x.att_date)}</td>
                    <td className="px-3 py-2.5">
                      {x.full_name ?? staffName.get(x.staff_id)} <span className="text-xs text-muted-foreground">{x.employee_code}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant={x.status === 'late' ? 'warning' : 'success'}>{x.status === 'late' ? 'Late' : 'On time'}</Badge>
                    </td>
                    <td className="px-5 py-2.5">{x.anomaly === 'missing_out_punch' ? 'No sign-out punch' : x.anomaly}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {unmatchedRows.length > 0 && (
          <section className="rounded-lg border border-warning/40 bg-card" data-testid="unmatched-list">
            <div className="border-b px-5 py-3">
              <h2 className="font-semibold">Unknown fingerprint numbers</h2>
              <p className="text-sm text-muted-foreground">These numbers scanned on a machine but are not matched to anyone yet. Match them and their scans are added to attendance.</p>
            </div>
            <div className="divide-y">
              {unmatchedRows.map((u) => (
                <div key={`${u.device_id}-${u.staff_device_code}`} className="space-y-3 px-5 py-4 text-sm" data-testid="unmatched-row">
                  <p>
                    Number <strong>{u.staff_device_code}</strong> on {u.device_serial} scanned {Number(u.punches)} {Number(u.punches) === 1 ? 'time' : 'times'}, last on{' '}
                    {formatDateTimePk(u.last_punch)}
                  </p>
                  {canWrite && <MapCodeForm devices={deviceList} staff={staffOptions} defaultDeviceId={u.device_id} defaultCode={u.staff_device_code} />}
                </div>
              ))}
            </div>
          </section>
        )}

        <h2 className="pt-2 text-lg font-semibold">Set up</h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-3 rounded-lg border bg-card p-5">
            <div>
              <h3 className="font-semibold">1. Working hours</h3>
              <p className="text-sm text-muted-foreground">Staff who scan in after the start time plus the grace period are marked late.</p>
            </div>
            {canWrite ? (
              <AttendanceRuleForm campusId={campus.id} startTime={startTime} graceMinutes={grace} />
            ) : (
              <p className="text-sm">
                Staff are on time until {startTime} plus {grace} minutes.
              </p>
            )}
          </section>

          <section className="space-y-3 rounded-lg border bg-card p-5">
            <div>
              <h3 className="font-semibold">2. Fingerprint machines</h3>
              <p className="text-sm text-muted-foreground">Add each machine by the serial number printed on it.</p>
            </div>
            {deviceList.length > 0 && (
              <ul className="divide-y rounded-md border">
                {(devices ?? []).map((d) => (
                  <li key={d.id} className="space-y-1 px-3 py-2.5 text-sm" data-testid="device-row">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        {d.label || d.device_serial} {d.label && <span className="font-normal text-muted-foreground">· {d.device_serial}</span>}
                      </span>
                      <Badge variant={d.last_seen_at ? 'success' : 'outline'}>{d.last_seen_at ? 'Connected' : 'Waiting for first scan'}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {d.last_seen_at ? `Last scans received ${formatDateTimePk(d.last_seen_at)}` : 'No scans received yet'} · {(maps ?? []).filter((m) => m.device_id === d.id).length}{' '}
                      staff matched
                    </p>
                    {canWrite && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-muted-foreground">Machine clock is wrong?</summary>
                        <div className="pt-2">
                          <p className="mb-2 text-muted-foreground">Enter how many seconds the machine&apos;s clock is ahead (positive) or behind (negative).</p>
                          <ClockOffsetForm deviceId={d.id} current={d.clock_offset_seconds} />
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canWrite && <RegisterDeviceForm campusId={campus.id} />}
          </section>
        </div>

        {canWrite && deviceList.length > 0 && (
          <section className="space-y-4 rounded-lg border bg-card p-5">
            <div>
              <h3 className="font-semibold">3. Match staff to their number on the machine</h3>
              <p className="text-sm text-muted-foreground">Each staff member is enrolled on the machine under a number. Enter that number here once.</p>
            </div>
            <MapCodeForm devices={deviceList} staff={staffOptions} />
            {campusMaps.length > 0 && (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="py-2 font-medium">Staff</th>
                    <th scope="col" className="py-2 font-medium">Machine</th>
                    <th scope="col" className="py-2 text-right font-medium">Number</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {campusMaps.map((m) => (
                    <tr key={`${m.device_id}-${m.staff_device_code}`}>
                      <td className="py-2">{staffName.get(m.staff_id) ?? 'Former staff'}</td>
                      <td className="py-2 text-muted-foreground">{serialOf.get(m.device_id)}</td>
                      <td className="py-2 text-right tabular-nums">{m.staff_device_code}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: 'warning' }) {
  return (
    <div className={cn('rounded-lg border bg-card p-4', tone === 'warning' && 'border-warning/40')}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-2xl font-semibold tabular-nums', tone === 'warning' && 'text-warning')}>{value}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
