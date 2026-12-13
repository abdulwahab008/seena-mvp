import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { GrievanceList, RaiseForm } from './grievance-forms';
import { roleLabel } from '@/lib/staff-roles';
import { frameActor } from '@/lib/frame';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Grievances' };

export const dynamic = 'force-dynamic';

const HANDLERS = ['super_admin', 'owner', 'hr_manager'];

export default async function GrievancesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await frameActor();
  if (!actor || ['parent', 'student'].includes(actor.role)) notFound();
  const handler = HANDLERS.includes(actor.role);

  const supabase = await supabaseServer();
  // Audit UX-07: a person's own grievances are all listed; the ones raised by others, which only HR
  // and the owner see, a page at a time.
  const columns = 'id, category, subject, description, status, resolution, created_at, raised_by';
  const [{ data: mine }, { rows: others, window }] = await Promise.all([
    allRows((from, to) => supabase.from('staff_grievance').select(columns).eq('raised_by', actor.userId).order('created_at', { ascending: false }).order('id').range(from, to)),
    handler
      ? readPage(
          (from, to) =>
            supabase.from('staff_grievance').select(columns, { count: 'exact' }).neq('raised_by', actor.userId).order('created_at', { ascending: false }).order('id').range(from, to),
          sp.page,
        )
      : Promise.resolve({ rows: [], window: null }),
  ]);

  const { data: handlerRows } = await supabase.rpc('staff_grievance_handlers');
  const handlers = (handlerRows ?? []).map((h) => ({ userId: h.user_id, name: h.full_name, role: roleLabel(h.app_role) }));

  return (
    <>
      <PageHeader
        title="Grievances"
        description={handler ? 'Grievances raised by staff. Only HR and the owner see them; principals do not. One that is about you is not shown to you.' : 'Raise a concern with HR in confidence. Only HR and the owner can read it; your principal cannot. If it is about one of them, say so and they will not see it.'}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          {handler && <GrievanceList title="Raised by staff" grievances={others} canHandle />}
          <GrievanceList title="Raised by you" grievances={mine} canHandle={false} />
        </div>
        <RaiseForm handlers={handlers} />
      </div>
      {window && <Pager window={window} what="grievances raised by staff" hrefFor={(p) => listHref('/staff/grievances', sp, { page: p > 1 ? String(p) : undefined })} />}
    </>
  );
}
