import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { one } from '@/lib/hr/current-role';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { formatDatePk } from '@/lib/dates';
import { StartExitButton } from './exit-forms';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Staff exits' };

export const dynamic = 'force-dynamic';

const STATUS_VARIANT: Record<string, 'info' | 'warning' | 'success'> = { initiated: 'info', clearance: 'warning', completed: 'success' };

export default async function StaffExitsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await frameActor();
  const supabase = await supabaseServer();
  const columns = 'id, exit_type, last_working_date, notice_shortfall_days, status, initiated_at, staff:staff_id(full_name, employee_code), items:staff_clearance_item(item_code, item_name, owner_role, is_mandatory, cleared_at, waived_at)';
  // Exits still open are read in full: they drive the department queue and who can still be started.
  const [{ rows: exits, window }, { data: open }] = await Promise.all([
    readPage((from, to) => supabase.from('staff_exit').select(columns, { count: 'exact' }).order('initiated_at', { ascending: false }).order('id').range(from, to), sp.page),
    allRows((from, to) => supabase.from('staff_exit').select(columns).neq('status', 'completed').order('initiated_at', { ascending: false }).order('id').range(from, to)),
  ]);

  type Item = { item_code: string; item_name: string; owner_role: string; is_mandatory: boolean; cleared_at: string | null; waived_at: string | null };
  const shape = (e: (typeof exits)[number]) => {
    const items = (e.items ?? []) as Item[];
    return { ...e, staff: one(e.staff), items, outstanding: items.filter((i) => i.is_mandatory && !i.cleared_at && !i.waived_at) };
  };
  const rows = exits.map(shape);
  const canStart = ['super_admin', 'owner', 'hr_manager'].includes(actor?.role ?? '');
  const leaving = new Set(open.map((e) => one(e.staff)?.employee_code));
  const { data: staff } = canStart ? await supabase.from('staff').select('id, full_name, employee_code').neq('employment_status', 'exited').order('full_name') : { data: [] };
  const mine = open.map(shape).flatMap((e) => e.outstanding.filter((i) => i.owner_role === actor?.role).map((i) => ({ exit: e, item: i })));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff exits"
        description="When someone leaves: each department signs off its part of the checklist, HR prepares the final settlement, then completes the exit. Their login stops working at once; their record is kept."
        actions={
          canStart ? (
            <StartExitButton staff={(staff ?? []).filter((s) => !leaving.has(s.employee_code)).map((s) => ({ id: s.id, name: `${s.full_name} (${s.employee_code})` }))} />
          ) : undefined
        }
      />

      {mine.length > 0 && (
        <Card data-testid="my-clearance">
          <CardHeader>
            <CardTitle className="text-base">Waiting for your department</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {mine.map(({ exit, item }) => (
              <div key={`${exit.id}-${item.item_code}`} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <span>
                  {exit.staff?.full_name} — {item.item_name}
                </span>
                <Link href={`/staff/exits/${exit.id}`} className="text-primary underline">
                  Open
                </Link>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All exits</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm" data-testid="exit-list">
          {rows.length === 0 && <p className="text-muted-foreground">No exits yet.</p>}
          {rows.map((e) => (
            <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" data-testid="exit-row">
              <span>
                <Link href={`/staff/exits/${e.id}`} className="font-medium underline">
                  {e.staff?.full_name}
                </Link>{' '}
                <span className="text-xs text-muted-foreground">
                  {e.exit_type.replace('_', ' ')} · last day {formatDatePk(e.last_working_date)}
                  {e.notice_shortfall_days > 0 ? ` · notice short by ${e.notice_shortfall_days} day(s)` : ''}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {e.status !== 'completed' && <span className="text-xs text-muted-foreground">{e.outstanding.length} item(s) outstanding</span>}
                <Badge variant={STATUS_VARIANT[e.status] ?? 'outline'}>{e.status}</Badge>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Pager window={window} what="exits" hrefFor={(p) => listHref('/staff/exits', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
