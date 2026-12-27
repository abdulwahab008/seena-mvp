import { supabaseServer } from '@/lib/supabase/server';
import { activeCampusFirst } from '@/lib/campus-context';
import { CounterView } from './counter-view';
import { FamilyCounterView } from './family-view';
import { ManagePanel, ShiftPanel, type CounterOption, type OpenSession, type RecentSession } from './shift-panel';
import { frameCampuses, frameRole } from '@/lib/frame';
import { allRows } from '@/lib/supabase/all-rows';
import { PageHeader } from '@/components/ui/page-header';

/** How many closed shifts the manager's panel lists. */
const RECENT_CLOSED = 15;

export const metadata = { title: 'Cash counter' };

export default async function CashCounterPage({ searchParams }: { searchParams: Promise<{ challan?: string }> }) {
  // A search result or a link can name the challan: the counter opens with it looked up.
  const initialChallanNo = ((await searchParams).challan ?? '').trim().slice(0, 40);
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: appUser } = await frameRole();
  const role = appUser?.app_role;
  // Front-desk staff run a shift for admission-fee cash; only fee collectors take challan payments here.
  const canCollect = role === 'super_admin' || role === 'owner' || role === 'accountant';
  const runsShift = canCollect || role === 'admissions_officer' || role === 'receptionist';
  const canManage = role === 'super_admin' || role === 'owner' || role === 'principal';

  let counters: CounterOption[] = [];
  let openSession: OpenSession | null = null;
  if (runsShift) {
    const { data: counterRows } = await supabase
      .from('cash_counter')
      .select('id, name, campus_id, variance_threshold_paisa')
      .eq('is_active', true)
      .order('name');
    counters = (counterRows ?? []).map((c) => ({ id: c.id, name: c.name, campusId: c.campus_id, thresholdPaisa: c.variance_threshold_paisa }));

    const { data: mine } = await supabase
      .from('cash_counter_session')
      .select('id, opened_at, opening_float_paisa, countersigned_by, counter:cash_counter(name)')
      .eq('opened_by', user!.id)
      .eq('status', 'open')
      .maybeSingle();
    if (mine) {
      const { data: totals } = await supabase.rpc('counter_session_totals', { p_session_id: mine.id });
      const t = totals as { receipt_count: number; cash_total_paisa: number; library_fine_cash_paisa?: number } | null;
      openSession = {
        id: mine.id,
        counterName: mine.counter?.name ?? 'Counter',
        openedAt: mine.opened_at,
        openingFloatPaisa: mine.opening_float_paisa,
        receiptCount: t?.receipt_count ?? 0,
        cashTotalPaisa: t?.cash_total_paisa ?? 0,
        libraryFinePaisa: t?.library_fine_cash_paisa ?? 0,
        countersigned: mine.countersigned_by !== null,
      };
    }
  }

  let campuses: { id: string; name: string }[] = [];
  let recent: RecentSession[] = [];
  let recentClosed = 0;
  let counterList: { id: string; name: string; campusName: string; thresholdPaisa: number }[] = [];
  if (canManage) {
    const { data: campusRows } = await frameCampuses('name');
    const { data: allCounters } = await supabase
      .from('cash_counter')
      .select('id, name, variance_threshold_paisa, campus:campus_id(name)')
      .eq('is_active', true)
      .order('name');
    counterList = (allCounters ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      campusName: c.campus?.name ?? '',
      thresholdPaisa: c.variance_threshold_paisa,
    }));
    campuses = await activeCampusFirst(campusRows);
    const columns =
      'id, status, opened_by, opening_float_paisa, system_total_paisa, declared_total_paisa, variance_paisa, countersigned_by, counter:cash_counter(name), opener:app_user!cash_counter_session_opened_by_fkey(full_name)';
    // Every open shift (one may be waiting for a countersignature), then the latest closed ones.
    // The latest 15 shifts of any kind used to be read, so an old shift still open dropped off.
    const [{ data: openRows }, { data: closedRows }] = await Promise.all([
      allRows((from, to) => supabase.from('cash_counter_session').select(columns).eq('status', 'open').order('opened_at', { ascending: false }).order('id').range(from, to)),
      supabase.from('cash_counter_session').select(columns).neq('status', 'open').order('opened_at', { ascending: false }).order('id').limit(RECENT_CLOSED),
    ]);
    recentClosed = (closedRows ?? []).length;
    recent = [...openRows, ...(closedRows ?? [])].map((s) => ({
      id: s.id,
      counterName: s.counter?.name ?? 'Counter',
      openedByName: s.opener?.full_name ?? 'Unknown',
      status: s.status,
      openingFloatPaisa: s.opening_float_paisa,
      systemTotalPaisa: s.system_total_paisa,
      declaredTotalPaisa: s.declared_total_paisa,
      variancePaisa: s.variance_paisa,
      countersigned: s.countersigned_by !== null,
      isOwnSession: s.opened_by === user!.id,
    }));
  }

  const firstCounter = canManage && counterList.length === 0;
  const management = canManage && (
    <ManagePanel campuses={campuses} recent={recent} recentClosed={recentClosed} recentLimit={RECENT_CLOSED} counters={counterList} />
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Cash counter" description="Open the counter, take fee cash, then count the cash and close the counter." />
      {runsShift && <ShiftPanel counters={counters} openSession={openSession} canManage={canManage} />}
      {firstCounter && management}
      {canCollect ? (
        <>
          <CounterView initialChallanNo={initialChallanNo} />
          <FamilyCounterView />
        </>
      ) : (
        !canManage &&
        !runsShift && <p className="text-sm text-muted-foreground">Only finance and front-desk staff use the cash counter.</p>
      )}
      {!firstCounter && management}
    </div>
  );
}
