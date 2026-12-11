import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { GrievanceList, RaiseForm } from './grievance-forms';
import { roleLabel } from '@/lib/staff-roles';
import { frameActor } from '@/lib/frame';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';

export const metadata = { title: 'Grievances' };

export const dynamic = 'force-dynamic';

const HANDLERS = ['super_admin', 'owner', 'hr_manager'];

export default async function GrievancesPage() {
  const actor = await frameActor();
  if (!actor || ['parent', 'student'].includes(actor.role)) notFound();
  const handler = HANDLERS.includes(actor.role);

  const supabase = await supabaseServer();
  const { data: grievances } = await supabase
    .from('staff_grievance')
    .select('id, category, subject, description, status, resolution, created_at, raised_by')
    .order('created_at', { ascending: false })
    .limit(200);

  const { data: handlerRows } = await supabase.rpc('staff_grievance_handlers');
  const handlers = (handlerRows ?? []).map((h) => ({ userId: h.user_id, name: h.full_name, role: roleLabel(h.app_role) }));

  const mine = (grievances ?? []).filter((g) => g.raised_by === actor.userId);
  const others = (grievances ?? []).filter((g) => g.raised_by !== actor.userId);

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
      <LatestOnlyNote shown={(grievances ?? []).length} limit={200} what="grievances" />
    </>
  );
}
