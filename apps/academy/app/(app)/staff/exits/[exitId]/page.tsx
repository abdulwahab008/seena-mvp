import { humanize } from '@/lib/utils';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { isHrWriter, one } from '@/lib/hr/current-role';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ClearButton, CompleteExitForm, WaiveForm } from '../exit-forms';
import { formatDateTimePk, formatDatePk } from '@/lib/dates';
import { formatPkr } from '@/lib/challan/html';
import { frameActor } from '@/lib/frame';

export const metadata = { title: 'Staff exit' };

export const dynamic = 'force-dynamic';

export default async function StaffExitPage({ params }: { params: Promise<{ exitId: string }> }) {
  const { exitId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(exitId)) notFound();
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const { data: exit } = await supabase
    .from('staff_exit')
    .select('id, staff_id, exit_type, notice_date, last_working_date, notice_period_days, notice_shortfall_days, status, reason, completed_at, teaching_left_assigned, staff:staff_id(full_name, employee_code)')
    .eq('id', exitId)
    .maybeSingle();
  if (!exit) notFound();
  const { data: items } = await supabase
    .from('staff_clearance_item')
    .select('item_code, item_name, owner_role, is_mandatory, cleared_at, waiver_reason, waived_at, sort_order')
    .eq('exit_id', exitId)
    .order('sort_order');
  const staff = one(exit.staff);
  const canHr = isHrWriter(actor?.role);
  const open = exit.status !== 'completed';
  const outstanding = (items ?? []).filter((i) => i.is_mandatory && !i.cleared_at && !i.waived_at);
  // What the person still holds, read live: books and fines at the library, periods on the
  // published timetable, sections they are class teacher of.
  const { data: checksRaw } = await supabase.rpc('staff_exit_checks', { p_exit_id: exitId });
  const checks = (checksRaw ?? null) as { loans_out: number; fines_paisa: number; timetable_periods: number; class_teacher_of: string[] } | null;
  const stillTeaching = !!checks && (checks.timetable_periods > 0 || checks.class_teacher_of.length > 0);
  const libraryOut = !!checks && (checks.loans_out > 0 || checks.fines_paisa > 0);
  const immediate = exit.exit_type === 'termination' || exit.exit_type === 'death';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold" data-testid="exit-staff">
            Exit: {staff?.full_name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {staff?.employee_code} · {humanize(exit.exit_type)} · last working date {formatDatePk(exit.last_working_date)}
            {exit.notice_date ? ` · notice given ${formatDatePk(exit.notice_date)}` : ''}
          </p>
          <p className="text-sm">
            <Link href={`/staff/${exit.staff_id}`} className="underline">
              Staff profile
            </Link>
          </p>
        </div>
        <Badge variant={open ? 'warning' : 'success'} data-testid="exit-status">
          {humanize(exit.status)}
        </Badge>
      </div>

      {exit.notice_shortfall_days > 0 && (
        <div className="rounded-md border border-warning bg-warning-muted p-3 text-sm" data-testid="notice-shortfall">
          Notice shortfall: {exit.notice_shortfall_days} day(s) against a contractual notice of {exit.notice_period_days} day(s). It is carried into the final settlement.
        </div>
      )}

      {open && checks && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Still with this person</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm" data-testid="exit-checks">
            {!libraryOut && !stillTeaching && <p className="text-muted-foreground">Nothing: no library books or fines, no timetable periods, no class.</p>}
            {checks.loans_out > 0 && <p data-testid="check-loans">Library books not returned: {checks.loans_out}</p>}
            {checks.fines_paisa > 0 && <p data-testid="check-fines">Library fines owing: {formatPkr(checks.fines_paisa)}</p>}
            {checks.timetable_periods > 0 && <p data-testid="check-periods">Periods a week on the published timetable: {checks.timetable_periods}</p>}
            {checks.class_teacher_of.length > 0 && <p data-testid="check-class">Class teacher of: {checks.class_teacher_of.join(', ')}</p>}
            {libraryOut && <p className="text-xs text-muted-foreground">The library cannot mark its item cleared until the books are back and the fines settled.</p>}
            {stillTeaching && (
              <p className="text-xs text-muted-foreground">
                {immediate
                  ? 'This exit takes effect at once. Give these periods and classes to someone else on the timetable afterwards.'
                  : 'Give these to someone else on the timetable before completing the exit. The owner can complete it without that.'}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Clearance checklist</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm" data-testid="clearance-list">
          {(items ?? []).length === 0 && <p className="text-muted-foreground">No clearance steps for this exit.</p>}
          {(items ?? []).map((i) => {
            const done = !!i.cleared_at;
            const waived = !!i.waived_at;
            const mine = actor?.role === i.owner_role;
            return (
              <div key={i.item_code} className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" data-testid={`clearance-${i.item_code}`}>
                <div>
                  <p className="font-medium">{i.item_name}</p>
                  <p className="text-xs text-muted-foreground">
                    Owner: {i.owner_role.replace('_', ' ')}
                    {done && i.cleared_at ? ` · cleared ${formatDatePk(i.cleared_at)}` : ''}
                    {waived ? ` · waived: ${i.waiver_reason}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {done && <Badge variant="success">cleared</Badge>}
                  {waived && <Badge variant="info">waived</Badge>}
                  {!done && !waived && <Badge variant="warning">outstanding</Badge>}
                  {open && !done && mine && <ClearButton exitId={exitId} itemCode={i.item_code} />}
                  {open && !done && !waived && canHr && <WaiveForm exitId={exitId} itemCode={i.item_code} />}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {['super_admin', 'owner', 'hr_manager', 'accountant'].includes(actor?.role ?? '') && (
        <p className="text-sm">
          <Link href={`/staff/exits/${exitId}/settlement`} className="underline" data-testid="settlement-link">
            Final settlement statement
          </Link>
        </p>
      )}

      {open && canHr && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Complete the exit</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              {outstanding.length === 0 ? 'Every mandatory item is cleared or waived.' : `${outstanding.length} item(s) still outstanding: ${outstanding.map((o) => o.item_name).join(', ')}.`} Completing the exit marks the person as having left and signs them out everywhere; it cannot be done before the last working date.
            </p>
            <CompleteExitForm exitId={exitId} stillTeaching={stillTeaching && !immediate} canLeaveTeaching={actor?.role === 'owner' || actor?.role === 'super_admin'} />
          </CardContent>
        </Card>
      )}
      {!open && exit.completed_at && <p className="text-sm text-muted-foreground">Completed {formatDateTimePk(exit.completed_at)}. Access was revoked at that moment.</p>}
      {!open && exit.teaching_left_assigned && (
        <p className="rounded-md border border-warning bg-warning-muted p-3 text-sm" data-testid="teaching-left">
          This person was still on the timetable or a class teacher when they left. Give those periods and classes to someone else on the timetable.
        </p>
      )}
    </div>
  );
}
