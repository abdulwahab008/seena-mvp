import { supabaseServer } from '@/lib/supabase/server';
import { CampusList } from './campus-list';
import { CreateCampusForm } from './create-campus-form';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Branches' };

export default async function CampusesPage() {
  const supabase = await supabaseServer();
  // No tenant_id filter here — RLS (campus_tenant_scope) already restricts
  // this to the signed-in user's own tenant.
  const { data: campuses } = await supabase
    .from('campus')
    .select('id, code, name, city, status')
    .order('code');

  return (
    <div className="space-y-6">
      <PageHeader title="Branches" description="Add each branch of your school here." />
      <CreateCampusForm />
      <CampusList campuses={campuses ?? []} />
    </div>
  );
}
